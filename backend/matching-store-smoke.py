"""Read-only normalized location-index checks in the disposable CI MySQL database."""
import gzip
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata

ROOT = Path(__file__).resolve().parents[1]
ROMANS = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII',
          'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX', 'XXI', 'XXII', 'XXIII']
SETTLEMENTS = json.loads((ROOT / 'dist/data/settlements.json').read_text(encoding='utf-8'))['settlements']
AREAS = json.loads((ROOT / 'dist/data/agglomerations.json').read_text(encoding='utf-8'))['areas']
with gzip.open(ROOT / 'dist/data/neighborhoods.json.gz', 'rt', encoding='utf-8') as runtime:
    assert runtime.readline().strip() == '[', 'Unexpected generated neighborhood runtime format.'
    NEIGHBORHOODS = json.loads(runtime.readline().rstrip(',\r\n'))['areas']
assert len(NEIGHBORHOODS) == 4308, 'The location-index verifier requires the full generated neighborhood catalog.'
with gzip.open(ROOT / 'dist/data/streets.json.gz', 'rt', encoding='utf-8') as runtime:
    assert runtime.readline().strip() == '[', 'Unexpected generated street runtime format.'
    street_header = json.loads(runtime.readline().rstrip(',\r\n'))
    STREET_IDS = set()
    for line in runtime:
        if line.strip() == ']':
            break
        identifier = json.loads(line.rstrip(',\r\n'))['id']
        assert re.fullmatch(r'street:[a-f0-9]{24}', identifier), 'Invalid canonical street identity.'
        assert identifier not in STREET_IDS, 'Duplicate canonical street identity.'
        STREET_IDS.add(identifier)
assert len(STREET_IDS) == street_header['count'] > 100000, 'The location-index verifier requires the full generated postal street catalog.'
KNOWN_IDS = ({'city:' + city for city in SETTLEMENTS}
             | {'district:Budapest:' + str(index) for index in range(1, 24)}
             | {area['id'] for area in AREAS}
             | {area['id'] for area in NEIGHBORHOODS}
             | STREET_IDS)


def normalize(value):
    return ''.join(character for character in unicodedata.normalize('NFD', value or '')
                   if unicodedata.category(character) != 'Mn').upper().strip()


CITIES_EXACT = {unicodedata.normalize('NFC', city).upper(): city for city in SETTLEMENTS}
CITIES_NORMALIZED = {}
for city in SETTLEMENTS:
    CITIES_NORMALIZED.setdefault(normalize(city), set()).add(city)
DISTRICTS = {normalize('Budapest ' + roman + '. kerület'): index
             for index, roman in enumerate(ROMANS, 1)}


def canonical_city(value):
    # Prefer case-insensitive but accent-sensitive identity. Komló and Kömlő
    # share an accent-stripped key, so only an unambiguous legacy alias may
    # fall back to that key; catalogue order must never choose a municipality.
    exact = CITIES_EXACT.get(unicodedata.normalize('NFC', (value or '').strip()).upper())
    if exact is not None:
        return exact
    choices = CITIES_NORMALIZED.get(normalize(value), set())
    return next(iter(choices)) if len(choices) == 1 else None


def strings(value):
    if value is None or not value.strip():
        return []
    parsed = json.loads(value)
    if parsed is None:
        return []
    if not isinstance(parsed, list) or any(item is not None and not isinstance(item, str) for item in parsed):
        raise ValueError('Invalid persisted string-array JSON.')
    return parsed


def district_number(value):
    clean = normalize(value).replace('BUDAPEST', '').replace('KERULET', '').replace('.', '').strip()
    if re.fullmatch(r'[0-9]+', clean):
        number = int(clean)
        return number if 1 <= number <= 23 else None
    return ROMANS.index(clean) + 1 if clean in ROMANS else None


def expected_ids(search):
    """Resolve the same canonical selections/legacy fallback as the source catalog."""
    try:
        explicit = strings(search['locationIdsJson'])
        if explicit:
            if len(explicit) > 200 or any(item not in KNOWN_IDS for item in explicit):
                return ['@invalid']
            result = sorted(set(explicit))
            return result if 0 < len(result) <= 200 else ['@invalid']
        districts = strings(search['districtsJson'])
        city = normalize(search['city'])
        direct = DISTRICTS.get(city)
        if direct is not None:
            return ['district:Budapest:' + str(direct)]
        if city.startswith('BUDAPEST '):
            number = district_number(city)
            return ['district:Budapest:' + str(number)] if number is not None else ['@invalid']
        canonical = canonical_city(search['city'])
        if canonical is None:
            return ['@invalid']
        if canonical != 'Budapest':
            return ['city:' + canonical]
        selected = [value for value in districts if value is not None and value.strip()]
        if not selected:
            return ['city:Budapest']
        numbers = [district_number(value) for value in selected]
        if any(number is None for number in numbers):
            return ['@invalid']
        result = sorted({'district:Budapest:' + str(number) for number in numbers})
        return result if 0 < len(result) <= 200 else ['@invalid']
    except (ValueError, TypeError):
        return ['@invalid']


def verify_legacy_identity_resolution():
    def legacy(city, districts=None):
        return expected_ids({'city': city, 'districtsJson': json.dumps(districts or []), 'locationIdsJson': '[]'})

    assert legacy('Komló') == ['city:Komló']
    assert legacy('Kömlő') == ['city:Kömlő']
    assert legacy('komló') == ['city:Komló']
    assert legacy('  KöMlŐ  ') == ['city:Kömlő']
    assert legacy(unicodedata.normalize('NFD', 'Komló')) == ['city:Komló']
    assert legacy(unicodedata.normalize('NFD', 'Kömlő')) == ['city:Kömlő']
    assert legacy('Komlo') == ['@invalid'], 'An ambiguous accent-free name must not select either municipality.'
    assert legacy('Gyor') == ['city:Győr'], 'Unique accent-free legacy names remain compatible.'
    assert legacy('debrecen') == ['city:Debrecen']
    assert legacy('Budapest') == ['city:Budapest']
    assert legacy('Budapest V. kerület') == ['district:Budapest:5']
    assert legacy('Budapest', ['V.', 'IX.']) == ['district:Budapest:5', 'district:Budapest:9']
    explicit = {'city': 'Komló', 'districtsJson': '[]', 'locationIdsJson': json.dumps(['city:Komló', 'city:Kömlő'])}
    assert expected_ids(explicit) == ['city:Komló', 'city:Kömlő']
    explicit['locationIdsJson'] = json.dumps(['city:Komló'] * 201)
    assert expected_ids(explicit) == ['@invalid'], 'The raw selection cap applies before duplicate removal.'


def query(container_id, sql):
    result = subprocess.run([
        'docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', container_id,
        'mysql', '--user=otthonra', '--default-character-set=utf8mb4', '--raw', '--batch',
        '--skip-column-names', 'otthonra_ci', '--execute', sql
    ], capture_output=True, text=True, encoding='utf-8', timeout=30)
    if result.returncode:
        raise SystemExit('The disposable MySQL location-index check could not read the database.')
    return result.stdout.strip()


def main():
    if os.environ.get('CI') != 'true' or len(sys.argv) != 2:
        raise SystemExit('Use only as a disposable GitHub CI location-index check.')
    container_id = sys.argv[1]
    if not re.fullmatch(r'[a-f0-9]{12,64}', container_id):
        raise SystemExit('Invalid disposable MySQL container ID.')
    verify_legacy_identity_resolution()
    indexes = query(container_id, """
        SELECT INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX
        FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchLocations'
        ORDER BY INDEX_NAME,SEQ_IN_INDEX
        """)
    definitions = {}
    for row in indexes.splitlines():
        name, column, position = row.split('\t')
        definitions.setdefault(name, []).append((int(position), column))
    columns = lambda name: [column for _, column in sorted(definitions.get(name, []))]
    assert columns('PRIMARY') == ['SearchRequestId', 'LocationId'], 'Missing or incorrectly ordered composite location primary key.'
    reverse = 'IX_SearchLocations_LocationId_SearchRequestId'
    assert columns(reverse) == ['LocationId', 'SearchRequestId'], 'The reverse-location covering index is unavailable or incorrectly ordered.'
    foreign_keys = query(container_id, """
        SELECT COUNT(*) FROM information_schema.KEY_COLUMN_USAGE
        WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='SearchLocations'
          AND COLUMN_NAME='SearchRequestId' AND REFERENCED_TABLE_NAME='SearchRequests'
          AND REFERENCED_COLUMN_NAME='Id'
        """)
    assert foreign_keys == '1', 'Location links must retain their search foreign key.'
    invalid_counts = query(container_id, """
        SELECT
          (SELECT COUNT(*) FROM SearchRequests s WHERE NOT EXISTS
             (SELECT 1 FROM SearchLocations l WHERE l.SearchRequestId=s.Id)),
          (SELECT COUNT(*) FROM SearchLocations l LEFT JOIN SearchRequests s
             ON s.Id=l.SearchRequestId WHERE s.Id IS NULL),
          (SELECT COUNT(*) FROM (SELECT SearchRequestId FROM SearchLocations
             GROUP BY SearchRequestId HAVING COUNT(*)>200) excessive)
        """)
    assert invalid_counts == '0\t0\t0', 'Missing, orphaned or excessively expanded location links.'
    assert query(container_id, """
        SELECT COUNT(*) FROM (
          SELECT SearchRequestId FROM SearchLocations GROUP BY SearchRequestId
          HAVING MIN(SortOrder)<>0 OR MAX(SortOrder)<>COUNT(*)-1
            OR COUNT(DISTINCT SortOrder)<>COUNT(*)
        ) invalid_order
        """) == '0', 'Normalized selections must preserve a unique, dense user-defined order.'


    geography_counts = query(container_id, """
        SELECT
          (SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='city'),
          (SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='neighborhood'),
          (SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='district'),
          (SELECT COUNT(*) FROM MatchingLocationMembers WHERE SelectionId LIKE 'street:%')
        """)
    assert geography_counts == '3155\t4308\t23\t0', \
        'Distance matching requires every original municipality, neighborhood and district boundary, without street proximity anchors.'
    assert query(container_id, "SELECT COUNT(*) FROM MatchingLocationAreas WHERE Id IN ('city:Komló','city:Kömlő')") == '2', \
        'Accent-distinct canonical municipalities must retain separate polygons.'
    identity_collations = query(container_id, """
        SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
          AND ((TABLE_NAME='MatchingLocationAreas' AND COLUMN_NAME='Id')
            OR (TABLE_NAME='MatchingLocationMembers' AND COLUMN_NAME IN ('SelectionId','AreaId'))
            OR (TABLE_NAME IN ('Properties','SearchLocations') AND COLUMN_NAME='LocationId'))
          AND COLLATION_NAME='utf8mb4_bin'
        """)
    assert identity_collations == '5', 'All canonical location identity keys must preserve accents and indexed equality.'
    spatial_indexes = query(container_id, """
        SELECT TABLE_NAME,INDEX_NAME,INDEX_TYPE FROM information_schema.STATISTICS
        WHERE TABLE_SCHEMA=DATABASE() AND (
          TABLE_NAME='Properties' AND INDEX_NAME='SX_Properties_Position'
          OR TABLE_NAME='MatchingLocationAreas' AND INDEX_NAME='SX_MatchingLocationAreas_Boundary')
        ORDER BY TABLE_NAME
        """)
    assert spatial_indexes.splitlines() == [
        'MatchingLocationAreas\tSX_MatchingLocationAreas_Boundary\tSPATIAL',
        'Properties\tSX_Properties_Position\tSPATIAL'
    ], 'Distance matching must retain both property-point and original-boundary spatial indexes.'
    position_column = query(container_id, """
        SELECT c.DATA_TYPE,c.IS_NULLABLE,g.SRS_ID FROM information_schema.COLUMNS c
        JOIN information_schema.ST_GEOMETRY_COLUMNS g ON g.TABLE_SCHEMA=c.TABLE_SCHEMA
          AND g.TABLE_NAME=c.TABLE_NAME AND g.COLUMN_NAME=c.COLUMN_NAME
        WHERE c.TABLE_SCHEMA=DATABASE() AND c.TABLE_NAME='Properties' AND c.COLUMN_NAME='Position'
        """)
    assert position_column == 'point\tNO\t4326', \
        'Every property must hold its one required SRID4326 spatial point directly.'
    assert query(container_id, """
        SELECT COUNT(*) FROM Properties WHERE Position IS NULL OR ST_SRID(Position)<>4326
          OR ST_GeometryType(Position)<>'POINT' OR NOT ST_IsValid(Position)
          OR ST_Latitude(Position) NOT BETWEEN -90 AND 90
          OR ST_Longitude(Position) NOT BETWEEN -180 AND 180
        """) == '0', 'A property has an absent or invalid persisted spatial point.'
    assert query(container_id, """
        SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE()
          AND TABLE_NAME IN ('MatchingPropertyPoints','NeighborhoodSearchAreas','StreetCatalog','__OtthonraStreetDataset')
        """) == '0', 'The consolidated schema must not retain duplicate point, boundary or postal tables.'
    assert query(container_id, """
        SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE()
          AND ((TABLE_NAME='Properties' AND COLUMN_NAME IN
            ('Latitude','Longitude','Neighborhood','NeighborhoodIdsJson','SecondaryHeatingType','SharedGarden'))
            OR (TABLE_NAME='SearchRequests' AND COLUMN_NAME IN ('LocationIdsJson','SharedGarden')))
        """) == '0', 'Coordinates, location memberships and retired fields must have one persisted representation.'
    # Exercise the actual MySQL 8.0/8.4 geographic point-to-polygon operation.
    # The outside point is close to the eastern edge, far from the center.
    boundary_distance = query(container_id, """
        SELECT
          ST_Distance(ST_GeomFromText('POINT(19.9 47.5)',4326,'axis-order=long-lat'),
            ST_GeomFromText('POLYGON((19 47,20 47,20 48,19 48,19 47))',4326,'axis-order=long-lat')),
          ST_Distance(ST_GeomFromText('POINT(20.1 47.5)',4326,'axis-order=long-lat'),
            ST_GeomFromText('POLYGON((19 47,20 47,20 48,19 48,19 47))',4326,'axis-order=long-lat'))
        """)
    inside, outside = map(float, boundary_distance.split('\t'))
    assert inside == 0 and 7000 < outside < 8000, \
        'Geographic matching must use distance to the selected area, zero inside and about7.5km outside this edge.'
    searches = query(container_id, 'SELECT Id FROM SearchRequests ORDER BY Id').splitlines()
    links = query(container_id, """
        SELECT JSON_OBJECT('searchId',SearchRequestId,'locationId',LocationId)
        FROM SearchLocations ORDER BY SearchRequestId,LocationId
        """)
    actual = {}
    for row in links.splitlines():
        value = json.loads(row)
        actual.setdefault(value['searchId'].lower(), []).append(value['locationId'])
    for identifier in searches:
        selections = actual.get(identifier.lower(), [])
        assert 0 < len(selections) <= 200 and len(selections) == len(set(selections)), \
            'A search must persist one unique, bounded location relation per choice.'
        assert all(choice in KNOWN_IDS for choice in selections) or selections == ['@invalid'], \
            'A persisted location relationship has no canonical catalogue identity.'
    checked = len(searches)

    # Observe the provider's real optimizer decision. A small fixture may make a
    # table scan cheaper; assert index availability above rather than force a plan.
    plan = json.loads(query(container_id, """
        EXPLAIN FORMAT=JSON SELECT DISTINCT SearchRequestId FROM SearchLocations
        WHERE LocationId IN ('city:Solymár','area:Budapest')
        """))
    assert isinstance(plan.get('query_block'), dict), 'MySQL did not return an actual JSON query plan.'
    observed = []

    def visit(value):
        if isinstance(value, dict):
            if 'table_name' in value:
                observed.append({name: value[name] for name in
                                 ['table_name', 'access_type', 'key', 'possible_keys', 'used_key_parts'] if name in value})
            for child in value.values():
                visit(child)
        elif isinstance(value, list):
            for child in value:
                visit(child)

    visit(plan)
    print(f'Location-index database check passed: {checked} canonical search selections; '
          'correct covering-index order, foreign key, no missing/orphaned/expanded links.')
    print('Observed MySQL reverse-location access paths: ' + json.dumps(observed, ensure_ascii=False))
    observed.clear()
    spatial_plan = json.loads(query(container_id, """
        EXPLAIN FORMAT=JSON SELECT Id FROM Properties FORCE INDEX (SX_Properties_Position)
        WHERE Archived=0 AND MBRIntersects(Position,
          ST_GeomFromText('POLYGON((16 45,23 45,23 49,16 49,16 45))',4326,'axis-order=long-lat'))
        """))
    visit(spatial_plan)
    assert len(observed) == 1 and observed[0].get('key') == 'SX_Properties_Position' \
        and observed[0].get('access_type') == 'range', \
        'The partial-ranking spatial predicate must support an actual R-tree range lookup on the property table.'
    print('Observed MySQL property spatial access path: ' + json.dumps(observed, ensure_ascii=False))



if __name__ == '__main__':
    main()
