"""Verify actual CI MySQL counts, durable receipts and reserved fake geocoding."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

if os.environ.get('CI') != 'true' or len(sys.argv) not in (2, 3) or not re.fullmatch(r'[a-f0-9]{12,64}', sys.argv[1]) or len(sys.argv) == 3 and sys.argv[2] not in ('--schema-only', '--enable-photo-wallets'):
    raise SystemExit('Use only a disposable GitHub CI MySQL container.')


def query(sql):
    result = subprocess.run(['docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', sys.argv[1],
                             'mysql', '--default-character-set=utf8mb4', '--user=otthonra', '--batch', '--skip-column-names',
                             'otthonra_ci', '--execute', sql], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('The disposable onboarding database assertion failed; SQL and credentials were not printed.')
    return result.stdout.strip().splitlines()


if len(sys.argv) == 3 and sys.argv[2] == '--enable-photo-wallets':
    prepared = json.loads(Path('.local/onboarding-fixture.json').read_text())
    owner_ids = [str(uuid.UUID(owner['id'])) for owner in prepared['owners']]
    assert len(owner_ids) == 2 and len(set(owner_ids)) == 2
    scoped = "','".join(owner_ids)
    assert query(f"SELECT COUNT(*) FROM Users WHERE Id IN ('{scoped}') AND Email LIKE 'onboarding-%@example.test'") == ['2']
    assert query(f"SELECT COUNT(*) FROM Users WHERE Id IN ('{scoped}') AND PhotoWalletEnabled=0") == ['2'], 'New registration must persist card-first policy even though old users default to wallet eligibility.'
    query(f"UPDATE Users SET PhotoWalletEnabled=1 WHERE Id IN ('{scoped}') AND Email LIKE 'onboarding-%@example.test'")
    print('Explicitly enabled wallet payment only for the two disposable onboarding SQL fixtures.')
    raise SystemExit(0)


for table in ['Properties', 'SearchRequests']:
    columns = query(f"SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA='otthonra_ci' AND TABLE_NAME='{table}' AND COLUMN_NAME IN ('CreationRequestId','CreationRequestHash') ORDER BY COLUMN_NAME")
    assert columns == ['CreationRequestHash\tYES', 'CreationRequestId\tYES'], 'Legacy rows need additive nullable creation columns.'
    index = query(f"SELECT NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA='otthonra_ci' AND TABLE_NAME='{table}' AND INDEX_NAME='IX_{table}_OwnerId_CreationRequestId' GROUP BY NON_UNIQUE")
    assert index == ['0\tOwnerId,CreationRequestId'], 'Owner-scoped retry uniqueness must be enforced by MySQL.'
assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261118-idempotent-entity-creation'") == ['1']
assert query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Neighborhood'") == ['0'], 'Property neighborhood names must derive from canonical memberships, without a stored text column.'
assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261226-land-property-profiles'") == ['1']
assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261226-land-map-location'") == ['1']
assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261227-commercial-property-profiles'") == ['1']
assert query("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('CK_Properties_CommercialAttributes','CK_SearchRequests_CommercialAttributes') AND ENFORCED='YES' ORDER BY CONSTRAINT_NAME") == ['CK_Properties_CommercialAttributes', 'CK_SearchRequests_CommercialAttributes']
assert query("SELECT COLUMN_NAME,IS_NULLABLE,DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='Properties' AND COLUMN_NAME='CommercialType') OR (TABLE_NAME='SearchRequests' AND COLUMN_NAME='CommercialTypesJson')) ORDER BY COLUMN_NAME") == ['CommercialType\tNO\tvarchar', 'CommercialTypesJson\tNO\tlongtext']
assert query("SELECT COUNT(*) FROM Properties WHERE Type='Üzlethelyiség' AND (Rooms<>0 OR WholeRooms IS NOT NULL OR HalfRooms IS NOT NULL)") == ['0']
assert query("SELECT COUNT(*) FROM SearchRequests WHERE Type='Üzlethelyiség' AND (MinRooms IS NOT NULL OR MaxRooms IS NOT NULL)") == ['0']
assert query("SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME IN ('NoPostalAddress','Position','StreetId') ORDER BY COLUMN_NAME") == ['NoPostalAddress\tNO', 'Position\tNO', 'StreetId\tYES'], 'Only a map-selected land plot may omit its postal street; every property still needs one spatial point.'
assert query("SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('CK_Properties_LandAttributes','CK_SearchRequests_LandAttributes') ORDER BY CONSTRAINT_NAME") == ['CK_Properties_LandAttributes', 'CK_SearchRequests_LandAttributes']
for table, fields in [('Properties', ['MaxBuildability', 'MaxBuildingHeight']), ('SearchRequests', ['MinBuildability', 'MinBuildingHeight'])]:
    actual = query(f"SELECT COLUMN_NAME,NUMERIC_PRECISION,NUMERIC_SCALE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='{table}' AND COLUMN_NAME IN ('{fields[0]}','{fields[1]}') ORDER BY COLUMN_NAME")
    assert actual == [fields[0] + '\t5\t2', fields[1] + '\t6\t2'], 'Land numeric storage must match the validated API bounds.'
if len(sys.argv) == 3:
    assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20270105-photo-purchase-activation'") == ['1']
    assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20270106-paused-listings'") == ['1']
    assert query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('Properties','SearchRequests') AND COLUMN_NAME='Paused' AND IS_NULLABLE='NO'") == ['2']
    assert query("SELECT COLUMN_DEFAULT FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Users' AND COLUMN_NAME='PhotoWalletEnabled'") == ['1'], 'The additive wallet flag must default every existing user to eligible.'
    assert query("SELECT COUNT(*) FROM Users WHERE PhotoWalletEnabled<>1") == ['0'], 'All users from the downgraded schema must retain the existing-user policy.'
    assert query("SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='PaymentOrders' AND COLUMN_NAME IN ('Purpose','PhotoPurchaseId','CheckoutUrl') ORDER BY COLUMN_NAME") == ['CheckoutUrl\tYES', 'PhotoPurchaseId\tYES', 'Purpose\tNO']
    assert query("SELECT Credits,AmountMinor,Currency,Status,Purpose,COALESCE(PhotoPurchaseId,'NULL'),COALESCE(CheckoutUrl,'NULL') FROM PaymentOrders WHERE Id='00000000-0000-4000-8000-000000000136'") == ['20\t500000\thuf\tpending\tcredits\tNULL\tNULL'], 'Existing credit-order identity, value and status must survive both upgrade and restart.'
    assert query("SELECT NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='PhotoPurchases' AND INDEX_NAME='IX_PhotoPurchases_OwnerId_RequestId' GROUP BY NON_UNIQUE") == ['0\tOwnerId,RequestId']
    assert query("SELECT COUNT(*) FROM information_schema.REFERENTIAL_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME IN ('FK_PhotoPurchases_Users_OwnerId','FK_PhotoPurchases_Properties_PropertyId','FK_PaymentOrders_PhotoPurchases_PhotoPurchaseId')") == ['3']
    for table in ['Properties', 'SearchRequests']:
        assert query(f"SELECT COUNT(*) FROM {table}")[0] != '0', 'The legacy upgrade must retain existing entities.'
        assert query(f"SELECT COUNT(*) FROM {table} WHERE CreationRequestId IS NOT NULL OR CreationRequestHash IS NOT NULL") == ['0'], 'Existing entities must keep nullable creation receipts.'
    fixture_path = Path(os.environ.get('OTTHONRA_UPGRADE_FIXTURE', '.local/schema-upgrade-fixture.json'))
    fixture = json.loads(fixture_path.read_text(encoding='utf-8'))
    fixture_fields = ('landPropertyId', 'landSearchId', 'propertyId', 'commercialPropertyId', 'commercialSearchId')
    assert all(field in fixture for field in fixture_fields), 'The upgrade fixture must record explicit land and commercial profile IDs before the schema downgrade.'
    try:
        land_property_id, land_search_id, residential_property_id, commercial_property, commercial_search = [str(uuid.UUID(fixture[field])) for field in fixture_fields]
    except (ValueError, TypeError, AttributeError):
        raise AssertionError('The upgrade fixture contains an invalid profile identity.') from None

    def clean_profile(table, profile_id, profile_type, cleared):
        assert profile_type in ('Telek', 'Üzlethelyiség')
        counts = query(f"SELECT COUNT(*),COALESCE(SUM(CASE WHEN Type='{profile_type}' THEN 1 ELSE 0 END),0),COALESCE(SUM(CASE WHEN {cleared} THEN 1 ELSE 0 END),0) FROM {table} WHERE Id='{profile_id}'")
        assert len(counts) == 1, 'Profile upgrade verification must return one aggregate row.'
        found, typed, clean = map(int, counts[0].split('\t'))
        assert (found, typed, clean) == (1, 1, 1), f'{table} {profile_type} upgrade invariant failed: found={found}, typed={typed}, cleared={clean}; expected all counts to equal 1.'

    clean_profile('Properties', land_property_id, 'Telek', "Rooms=0 AND WholeRooms IS NULL AND HalfRooms IS NULL AND LotArea IS NULL AND `Condition`='' AND Building='' AND Balcony IS NULL AND Elevator=0 AND Floor IS NULL AND BuildingFloors IS NULL")
    clean_profile('SearchRequests', land_search_id, 'Telek', "MinRooms IS NULL AND MaxRooms IS NULL AND Balcony=0 AND Elevator=0 AND MoveIn=''")
    clean_profile('Properties', commercial_property, 'Üzlethelyiség', "Rooms=0 AND WholeRooms IS NULL AND HalfRooms IS NULL AND CommercialType='' AND Floor=2 AND BuildingFloors IS NULL")
    clean_profile('SearchRequests', commercial_search, 'Üzlethelyiség', "MinRooms IS NULL AND MaxRooms IS NULL AND CommercialTypesJson='[]'")
    def rejected(table, assignment, predicate):
        result = subprocess.run(['docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', sys.argv[1],
                                 'mysql', '--default-character-set=utf8mb4', '--user=otthonra', '--batch', '--skip-column-names', 'otthonra_ci', '--execute',
                                 f"START TRANSACTION; UPDATE {table} SET {assignment} WHERE {predicate} LIMIT 1; ROLLBACK;"], capture_output=True, text=True)
        assert result.returncode != 0, 'MySQL must reject invalid profile data independently of API validation.'
        assert '3819' in result.stderr or '1048' in result.stderr, 'A profile write must fail its CHECK or NOT NULL constraint.'

    for assignment in ["LandWater='available'", "LandType='unknown'", "LandZone='unknown'", 'MaxBuildability=101', 'MaxBuildingHeight=-1', 'Rooms=1']:
        rejected('Properties', assignment, f"Id='{land_property_id}'")
    for assignment in ['StreetId=NULL', "NoPostalAddress=1", "HouseNumber=''"]:
        rejected('Properties', assignment, f"Id='{residential_property_id}'")
    for assignment in ["CommercialType='unknown'", 'Rooms=1', 'WholeRooms=1', 'HalfRooms=1']:
        rejected('Properties', assignment, f"Id='{commercial_property}'")
    rejected('Properties', "CommercialType='Utcai bejáratos'", f"Id='{residential_property_id}'")
    for assignment in ["CommercialTypesJson='[\"unknown\"]'", "CommercialTypesJson='[\"Egyéb\",\"Egyéb\"]'", "CommercialTypesJson='{}'", 'CommercialTypesJson=NULL', 'MinRooms=1', 'MaxRooms=1']:
        rejected('SearchRequests', assignment, f"Id='{commercial_search}'")
    query(f"START TRANSACTION; UPDATE Properties SET CommercialType='Utcai bejáratos',Floor=NULL,BuildingFloors=NULL,FloorIsUpperRange=0 WHERE Id='{commercial_property}'; UPDATE SearchRequests SET CommercialTypesJson='[\"Utcai bejáratos\",\"Egyéb\"]' WHERE Id='{commercial_search}'; ROLLBACK;")
    rejected('Properties', "LandWater='plot'", f"Id='{residential_property_id}'")
    for assignment in ["LandWaterOptionsJson='[\"available\"]'", "LandWaterOptionsJson='[[\"plot\"]]'", "LandWaterOptionsJson='[1]'", "LandWaterOptionsJson='{}'", "LandWaterOptionsJson='[\"plot\",\"plot\"]'", 'LandWaterOptionsJson=NULL', 'MinBuildability=101', 'MinBuildingHeight=-1', 'MinRooms=1']:
        rejected('SearchRequests', assignment, f"Id='{land_search_id}'")
    query(f"START TRANSACTION; UPDATE Properties SET MaxBuildability=0,MaxBuildingHeight=0,LandWater='plot' WHERE Id='{land_property_id}'; UPDATE SearchRequests SET MinBuildability=0,MinBuildingHeight=0,LandWaterOptionsJson='[\"plot\",\"street\"]' WHERE Id='{land_search_id}'; ROLLBACK;")
    print('Legacy onboarding upgrade: existing entities retained, nullable receipts, unique owner indexes and clean land/commercial metadata verified.')
    raise SystemExit(0)

fixture = json.loads(Path('.local/onboarding-fixture.json').read_text())
owners = [str(uuid.UUID(owner['id'])) for owner in fixture['owners']]
assert len(owners) == 2
for kind, table in [('property', 'Properties'), ('search', 'SearchRequests')]:
    expected = [row for row in fixture['rows'] if row['kind'] == kind]
    assert len(expected) == 6
    actual = query(f"SELECT Id,OwnerId,Archived,COALESCE(CreationRequestId,'NULL'),COALESCE(CHAR_LENGTH(CreationRequestHash),0) FROM {table} WHERE OwnerId IN ('{owners[0]}','{owners[1]}') ORDER BY Id")
    assert len(actual) == len(expected), 'The real database contains duplicate onboarding creations.'
    by_id = {str(uuid.UUID(row['id'])): row for row in expected}
    for line in actual:
        entity_id, owner_id, archived, key, hash_length = line.split('\t')
        row = by_id[entity_id]
        assert owner_id == str(uuid.UUID(row['ownerId']))
        assert int(archived) == int(row['archived'])
        assert key == (str(uuid.UUID(row['creationRequestId'])) if row['creationRequestId'] else 'NULL')
        assert int(hash_length) == (64 if row['creationRequestId'] else 0)
        if kind == 'property' and row.get('photoSlotIds'):
            slots = json.loads(query(f"SELECT PhotoSlotsJson FROM Properties WHERE Id='{entity_id}'")[0])
            assert sorted(slot['id'] for slot in slots) == sorted(str(uuid.UUID(slot_id)) for slot_id in row['photoSlotIds']), 'Retries must preserve the originally purchased rights.'
            assert len(slots) == 2, 'The initial empty-photo property creation must purchase both approved places atomically.'
            expected_edits = 1 if row['archived'] else 0
            assert query(f"SELECT COUNT(*) FROM PropertyParameterEdits WHERE PropertyId='{entity_id}'") == [str(expected_edits)], 'Photo-only attachment/retry must not consume the material-parameter edit allowance.'
for owner in fixture['owners']:
    owner_id = str(uuid.UUID(owner['id']))
    assert query(f"SELECT Credits FROM Users WHERE Id='{owner_id}'") == [str(owner['credits'])]
    assert query(f"SELECT COUNT(*),SUM(Amount) FROM CreditEntries WHERE UserId='{owner_id}' AND Amount<0") == ['1\t-2'], 'The original photo purchase must have exactly one durable debit.'
providers = query(f"SELECT DISTINCT GeocodingProvider FROM Properties WHERE OwnerId IN ('{owners[0]}','{owners[1]}')")
assert providers == ['test-fixture'], 'Fictional onboarding properties must use the reserved TEST provider.'
print('Onboarding MySQL store: exact row counts, archive state, owner-scoped unique indexes, SHA256 receipts and TEST geocoding passed.')
