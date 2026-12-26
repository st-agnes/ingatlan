"""Packaged postal catalogue and indexed association checks in disposable CI MySQL only.

record/verify inspect stable database state; constraint probes always roll back.
stale deliberately clears one
association and its version in the disposable service; after an API restart,
rebuilt proves that backfill changes only StreetId and runs once per version.
"""
import gzip
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
STATE = ROOT / '.local/street-store-fixture.json'
PHASES = ('record', 'verify', 'stale', 'rebuilt')
ROMANS = ('I.', 'II.', 'III.', 'IV.', 'V.', 'VI.', 'VII.', 'VIII.', 'IX.', 'X.', 'XI.', 'XII.',
          'XIII.', 'XIV.', 'XV.', 'XVI.', 'XVII.', 'XVIII.', 'XIX.', 'XX.', 'XXI.', 'XXII.', 'XXIII.')
STREET_INDEX = 'IX_Properties_Archived_Type_StreetId'


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')).hexdigest()


def source_catalog():
    expected = {}
    with gzip.open(ROOT / 'dist/data/streets.json.gz', 'rt', encoding='utf-8') as runtime:
        assert runtime.readline().strip() == '[', 'Unexpected generated postal runtime format.'
        header = json.loads(runtime.readline().rstrip(',\r\n'))
        assert header['schemaVersion'] == 1 and re.fullmatch(r'[a-f0-9]{64}', header['datasetVersion'])
        for line in runtime:
            if line.strip() == ']':
                break
            row = json.loads(line.rstrip(',\r\n'))
            identifier = row['id']
            assert re.fullmatch(r'street:[a-f0-9]{24}', identifier) and identifier not in expected
            expected[identifier] = row
    assert len(expected) == header['count'] > 100000, 'The full reviewed postal catalog is required.'
    assert header['stats']['unmappedSourceRows'] == 0 and header['stats']['coveredMunicipalities'] == 3155
    return header, expected


def query(container, statement, stage='postal query'):
    result = subprocess.run([
        'docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', container,
        'mysql', '--user=otthonra', '--default-character-set=utf8mb4', '--raw', '--batch',
        '--skip-column-names', 'otthonra_ci', '--execute', statement
    ], capture_output=True, text=True, encoding='utf-8', timeout=45)
    if result.returncode:
        # A bounded code and stage identify SQL failures without printing the
        # command, connection details, or any returned fixture address values.
        error = re.search(r'ERROR ([0-9]{4,5})(?: \(([A-Z0-9]{5})\))?', result.stderr)
        code = ('MySQL ' + error.group(1) + (('/' + error.group(2)) if error.group(2) else '')) if error else 'command failure'
        statement_id = hashlib.sha256(statement.encode('utf-8')).hexdigest()[:12]
        raise SystemExit(f'The disposable MySQL {stage} failed ({code}; statement {statement_id}).')
    return result.stdout.strip()


def markers(container, header):
    association = query(container, 'SELECT DatasetVersion,PolicyVersion,ReclassifiedAt FROM __OtthonraStreetAssociation WHERE Id=1', 'association marker').split('\t')
    assert len(association) == 3 and association[0] == header['datasetVersion'] \
        and association[1] == '20261226-postal-or-map-land-v3' and association[2]
    assert query(container, 'SELECT COUNT(*) FROM __OtthonraStreetAssociation') == '1'
    assert query(container, "SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version IN ('20261217-required-catalogue-street','20261226-land-map-location')") == '2', 'Both postal and map-land schema contracts must be initialized.'
    return {'association': association}


def catalog(container, expected):
    # The complete reviewed catalogue is packaged with the API, not copied into
    # MySQL. Existing associations must nevertheless resolve to that same source.
    assert query(container, "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() "
                 "AND TABLE_NAME IN ('StreetCatalog','__OtthonraStreetDataset')") == '0', \
        'Postal display/search metadata must not be duplicated in SQL.'
    native = query(container, "SELECT JSON_OBJECT('streetId',StreetId,'noPostalAddress',NoPostalAddress,'city',City,'district',District,'postalCode',PostalCode,'locationId',LocationId) "
                   "FROM Properties WHERE StreetId IS NOT NULL ORDER BY Id", 'association catalogue scope')
    for line in native.splitlines():
        row = json.loads(line)
        street = expected.get(row['streetId'])
        assert street is not None, 'An associated property refers to an unknown packaged postal identity.'
        assert row['noPostalAddress'] == 0, 'A map-only plot must not retain a postal identity.'
        assert row['city'] == street['city'], 'An association escaped its canonical municipality.'
        if row['district']:
            assert row['district'] == street['district'], 'An association escaped its canonical Budapest district.'
        if row['postalCode']:
            assert row['postalCode'] in street['postalCodes'], 'An association escaped its postal scope.'
        if row['locationId'].startswith('city:'):
            assert row['locationId'] == 'city:' + street['city']
        elif row['locationId'].startswith('district:Budapest:'):
            roman = street['district']
            assert street['city'] == 'Budapest' and roman in ROMANS
            assert row['locationId'] == 'district:Budapest:' + str(ROMANS.index(roman) + 1)
        else:
            raise AssertionError('An associated property has no canonical municipality/district identity.')


def definitions(container, table):
    assert table in ('Properties', 'SearchLocations')
    rows = query(container, "SELECT INDEX_NAME,COLUMN_NAME,SEQ_IN_INDEX FROM information_schema.STATISTICS "
                 f"WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='{table}' ORDER BY INDEX_NAME,SEQ_IN_INDEX", 'index definition')
    indexes = {}
    for row in rows.splitlines():
        name, column, position = row.split('\t')
        indexes.setdefault(name, []).append((int(position), column))
    return {name: [column for _, column in sorted(columns)] for name, columns in indexes.items()}


def tables_in_plan(value):
    if isinstance(value, dict):
        if 'table_name' in value:
            yield value
        for child in value.values():
            yield from tables_in_plan(child)
    elif isinstance(value, list):
        for child in value:
            yield from tables_in_plan(child)


def constraint_writes(container):
    postal_id = query(container, "SELECT Id FROM Properties WHERE NoPostalAddress=0 AND Type='Lakás' ORDER BY Id LIMIT 1")
    land_id = query(container, "SELECT Id FROM Properties WHERE NoPostalAddress=0 AND Type='Telek' ORDER BY Id LIMIT 1")
    assert all(re.fullmatch(r'[a-f0-9-]{36}', identifier) for identifier in (postal_id, land_id)), 'Seed a postal apartment and plot for the actual SQL constraint probes.'
    map_assignment = "NoPostalAddress=1,StreetId=NULL,HouseNumber='',PostalCode='',Address='',HideStreet=1,HideHouseNumber=1"
    # Each mysql invocation owns its connection. Failed statements cannot commit
    # preceding work, and the successful positive probe explicitly rolls back.
    for assignment in ['StreetId=NULL', 'NoPostalAddress=2', map_assignment]:
        result = subprocess.run([
            'docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', container,
            'mysql', '--user=otthonra', '--default-character-set=utf8mb4', '--batch', '--skip-column-names',
            'otthonra_ci', '--execute', f"START TRANSACTION; UPDATE Properties SET {assignment} WHERE Id='{postal_id}'; ROLLBACK;"
        ], capture_output=True, text=True, encoding='utf-8', timeout=45)
        assert result.returncode != 0 and re.search(r'ERROR 3819\b', result.stderr) and 'CK_Properties_RequiredStreet' in result.stderr, \
            'MySQL must reject a NULL postal street, invalid mode or a map-only apartment through the conditional CHECK, not physical NOT NULL.'
    valid_map = query(container, f"START TRANSACTION; UPDATE Properties SET {map_assignment} WHERE Id='{land_id}'; "
                      f"SELECT NoPostalAddress,StreetId IS NULL,HouseNumber='',PostalCode='',Address='',HideStreet,HideHouseNumber,Position IS NOT NULL FROM Properties WHERE Id='{land_id}'; ROLLBACK;", 'conditional map-land constraint probe')
    assert valid_map == '\t'.join(['1'] * 8), 'The same conditional CHECK must allow a plot with one required point and no invented postal address.'


def indexed_associations(container, expected, check_writes=False):
    indexes = definitions(container, 'Properties')
    assert indexes.get(STREET_INDEX) == ['Archived', 'Type', 'StreetId'], 'Missing or incorrectly ordered property street index.'
    reverse = 'IX_SearchLocations_LocationId_SearchRequestId'
    assert definitions(container, 'SearchLocations').get(reverse) == ['LocationId', 'SearchRequestId']
    column = query(container, "SELECT DATA_TYPE,IS_NULLABLE,CHARACTER_MAXIMUM_LENGTH,CHARACTER_SET_NAME,COLLATION_NAME "
                   "FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='StreetId'").split('\t')
    assert column == ['varchar', 'YES', '64', 'ascii', 'ascii_bin'], 'The case-exact street key is nullable only for map-selected plots through its CHECK.'
    mode = query(container, "SELECT DATA_TYPE,IS_NULLABLE,COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='NoPostalAddress'").split('\t')
    assert mode == ['tinyint', 'NO', '0'], 'The address mode must be explicit, required and default to ordinary postal addressing.'
    assert query(container, "SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND CONSTRAINT_NAME='CK_Properties_RequiredStreet' AND CONSTRAINT_TYPE='CHECK' AND ENFORCED='YES'") == '1', 'A nullable street key still needs its enforced conditional address CHECK.'
    assert query(container, "SELECT COUNT(*) FROM Properties WHERE NoPostalAddress NOT IN (0,1) OR (NoPostalAddress=0 AND (StreetId IS NULL OR TRIM(HouseNumber)='')) OR (NoPostalAddress=1 AND (Type<>'Telek' OR StreetId IS NOT NULL OR HouseNumber<>'' OR PostalCode<>'' OR Address<>'' OR HideStreet<>1 OR HideHouseNumber<>1 OR Position IS NULL))") == '0', 'Every row must obey its postal or map-land address mode.'
    if check_writes:
        constraint_writes(container)
    assert query(container, "SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Street'") == '0', 'Street names belong only to the embedded catalogue.'
    sample = next(iter(expected))
    assert re.fullmatch(r'street:[a-f0-9]{24}', sample)
    observed = []
    for statement, name, parts in [
        (f"SELECT Id FROM Properties FORCE INDEX ({STREET_INDEX}) WHERE Archived=0 AND Type='Lakás' AND StreetId='{sample}'",
         STREET_INDEX, ['Archived', 'Type', 'StreetId']),
        (f"SELECT SearchRequestId FROM SearchLocations FORCE INDEX ({reverse}) WHERE LocationId='{sample}'",
         reverse, ['LocationId'])
    ]:
        plan = json.loads(query(container, 'EXPLAIN FORMAT=JSON ' + statement, 'covering index explain'))
        tables = list(tables_in_plan(plan))
        assert len(tables) == 1 and tables[0].get('key') == name, 'The exact street predicate cannot use its covering index.'
        assert tables[0].get('used_key_parts') == parts, 'The exact street predicate did not bind the expected index prefix.'
        assert tables[0].get('access_type') in ('const', 'ref', 'range'), 'A street predicate required a full city/table scan.'
        observed.append({key: tables[0][key] for key in ('table_name', 'access_type', 'key', 'used_key_parts')})
    return observed


def protected_signature(container, identifier):
    assert re.fullmatch(r'[a-f0-9-]{36}', identifier)
    columns = ('City', 'District', 'LocationId', 'NoPostalAddress', 'Address', 'HouseNumber', 'PostalCode',
               'HEX(ST_AsWKB(Position))', 'GeocodedAt', 'GeocodingProvider', 'GeocodingPlaceId', 'GeocodingQuality',
               'GeocodingAddressKey')
    address = query(container, 'SELECT SHA2(CAST(JSON_ARRAY(' + ','.join(columns) + ") AS CHAR),256) FROM Properties WHERE Id='" + identifier + "'")
    links = query(container, "SELECT NeighborhoodId FROM PropertyNeighborhoods WHERE PropertyId='" + identifier + "' ORDER BY NeighborhoodId")
    assert re.fullmatch(r'[a-f0-9]{64}', address), 'The stale association fixture disappeared.'
    return {'address': address, 'neighborhoodLinks': links}


def save(state):
    STATE.parent.mkdir(parents=True, exist_ok=True)
    STATE.write_text(json.dumps(state, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
    STATE.chmod(0o600)


def main():
    if os.environ.get('CI') != 'true' or len(sys.argv) != 3 or sys.argv[2] not in PHASES:
        raise SystemExit('Use only as a disposable GitHub CI postal street check: CONTAINER record|verify|stale|rebuilt.')
    container, phase = sys.argv[1:]
    if not re.fullmatch(r'[a-f0-9]{12,64}', container):
        raise SystemExit('Invalid disposable MySQL container ID.')
    header, expected = source_catalog()
    if phase == 'stale':
        state = json.loads(STATE.read_text(encoding='utf-8'))
        assert markers(container, header) == state['markers'], 'Only a current, recorded association version may be made stale.'
        selected = query(container, "SELECT Id,StreetId FROM Properties WHERE NoPostalAddress=0 AND StreetId IS NOT NULL ORDER BY Id LIMIT 1").split('\t')
        assert len(selected) == 2 and re.fullmatch(r'[a-f0-9-]{36}', selected[0]) and selected[1] in expected, 'Seed a canonical street property before exercising association backfill.'
        state['stale'] = {'id': selected[0], 'streetId': selected[1], 'protected': protected_signature(container, selected[0])}
        save(state)
        # Reconstruct the old nullable/text representation only in disposable CI.
        # The next initializer must repair it without losing business history.
        query(container, "ALTER TABLE Properties DROP CHECK CK_Properties_RequiredStreet")
        query(container, "ALTER TABLE Properties ADD COLUMN Street VARCHAR(180) NOT NULL DEFAULT ''")
        street_hex = expected[selected[1]]['streetName'].encode('utf-8').hex()
        query(container, "UPDATE Properties SET Street=CONVERT(0x" + street_hex + " USING utf8mb4), StreetId=NULL WHERE Id='" + selected[0] + "'")
        query(container, "DELETE FROM __OtthonraSchemaVersions WHERE Version='20261217-required-catalogue-street'")
        query(container, "UPDATE __OtthonraStreetAssociation SET DatasetVersion='" + '0' * 64 + "' WHERE Id=1")
        print('Prepared one stale postal association in the disposable CI database.')
        return

    current = markers(container, header)
    catalog(container, expected)
    observed = indexed_associations(container, expected, check_writes=phase in ('record', 'rebuilt'))
    if phase == 'record':
        save({'markers': current})
    else:
        state = json.loads(STATE.read_text(encoding='utf-8'))
        if phase == 'rebuilt':
            stale = state['stale']
            actual = query(container, "SELECT StreetId FROM Properties WHERE Id='" + stale['id'] + "'")
            assert actual == stale['streetId'], 'Versioned address backfill did not restore the unique canonical street.'
            assert protected_signature(container, stale['id']) == stale['protected'], 'Street backfill changed address, coordinates, geocoder data or neighborhood memberships.'
            assert current['association'] != state['markers']['association'], 'Stale association version did not complete a new backfill pass.'
            state['markers'] = current
            del state['stale']
            save(state)
        else:
            assert current == state['markers'], 'A current catalog/association version must preserve import and backfill timestamps.'
    print(f'Postal MySQL {phase} passed: {header["count"]} packaged source identities, no SQL catalogue, preserved association marker, conditional postal/map-land addresses, no duplicate street column and covering street indexes.')
    print('Observed MySQL exact street access paths: ' + json.dumps(observed, ensure_ascii=False))


if __name__ == '__main__':
    main()
