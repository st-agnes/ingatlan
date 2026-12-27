"""Read-only checks of embedded fixture resets in the disposable CI MySQL database."""
import os
import json
from pathlib import Path
import re
import subprocess
import sys

if os.environ.get('CI') != 'true' or len(sys.argv) != 3 or sys.argv[2] not in ('changed', 'reset'):
    raise SystemExit('Use only as a disposable GitHub CI startup-fixture check.')
container_id, phase = sys.argv[1:]
if not re.fullmatch(r'[a-f0-9]{12,64}', container_id):
    raise SystemExit('Invalid disposable container ID.')

def query(sql):
    result = subprocess.run([
        'docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', container_id,
        'mysql', '--user=otthonra', '--default-character-set=utf8mb4', '--batch', '--skip-column-names',
        'otthonra_ci', '--execute', sql
    ], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('The disposable MySQL fixture check could not read the test database.')
    return result.stdout.strip()

catalog = json.loads((Path(__file__).parent / 'Otthonra.Api' / 'Data' / 'test-fixtures.json').read_text())
fixture_counts = {kind: sum(row['kind'] == kind for row in catalog['fixtures']) for kind in ('property', 'search')}

# Derive the prepared activity graph from the same versioned catalog used at startup.
fixtures = {row['key']: row for row in catalog['fixtures']}
users = {row['key']: row for row in catalog['users']}
scenarios = catalog.get('activityScenarios', [])
seed_interests = sum(len(row['actors']) for row in scenarios)
# Negative replies are persisted decisions, but create no interest notification
# and consume no credits. Keep these totals separate in the SQL goldens.
lifecycle = catalog.get('lifecycleScenarios', [])
seed_decisions = seed_interests + sum(bool(row.get('rejectedBy')) for row in scenarios) + sum(bool(row.get('negativeActor')) for row in lifecycle)
seed_matches = sum(len(row['actors']) == 2 for row in scenarios)
seed_messages = sum(bool(row.get(field)) for row in scenarios for field in ('propertyMessage', 'searchMessage'))
charges = [(index, row, 2 if actor == 'property' else int(users[fixtures[row['search']]['owner']].get('accountType') == 'agent'))
           for index, row in enumerate(scenarios) for actor in row['actors']]
costs = [cost for _, _, cost in charges]
# Match TestActivitySeed's one-sided, unseen, positively charged overdue rows.
# Its deterministic 10ms scenario offsets also count toward the exact deadline.
refund_costs = [cost for index, row, cost in charges
                if len(row['actors']) == 1 and not row.get('rejectedBy') and cost > 0 and not row.get('recipientSeen')
                and (row.get('minutesAgo') or 0) * 60000 - (index + 1) * 10 >= 14 * 86400000]
seed_charges = sum(costs)
seed_entries = len(users) + len(catalog.get('feedbackScenarios', [])) + sum(cost > 0 for cost in costs) + len(refund_costs)
seed_balance = sum(user.get('startingCredits', 100) for user in users.values()) - sum(row['size'] for row in catalog.get('feedbackScenarios', [])) - seed_charges + sum(refund_costs)
seed_notices = len(users) + seed_interests + 2 * seed_matches + seed_messages + len(refund_costs) + sum(bool(row.get('discoveryNotification')) for row in lifecycle)

expressions = {
    'users': '(SELECT COUNT(*) FROM Users)',
    'agents': "(SELECT COUNT(*) FROM Users WHERE AccountType='agent')",
    'properties': '(SELECT COUNT(*) FROM Properties)',
    'searches': '(SELECT COUNT(*) FROM SearchRequests)',
    'decisions': '(SELECT COUNT(*) FROM Decisions)',
    'matches': '(SELECT COUNT(*) FROM Matches)',
    'messages': '(SELECT COUNT(*) FROM Messages)',
    'reports': '(SELECT COUNT(*) FROM UserReports)',
    'credit_entries': '(SELECT COUNT(*) FROM CreditEntries)',
    'sum_credits': '(SELECT COALESCE(SUM(Credits),0) FROM Users)',
    'archived_properties': '(SELECT COUNT(*) FROM Properties WHERE Archived=1)',
    'payment_orders': '(SELECT COUNT(*) FROM PaymentOrders)',
    'feedback_packages': '(SELECT COUNT(*) FROM FeedbackPackages)',
    'feedback_invitations': '(SELECT COUNT(*) FROM FeedbackInvitations)',
    'feedback_ready_buyers': '(SELECT COUNT(*) FROM Users WHERE FeedbackPassCounter=19)',
    'notifications': '(SELECT COUNT(*) FROM UserNotifications)',
    'read_notifications': '(SELECT COUNT(*) FROM UserNotifications WHERE ReadAt IS NOT NULL)',
    'discovery_subscriptions': '(SELECT COUNT(*) FROM DiscoveryAlertSubscriptions)',
    'discovery_enabled': '(SELECT COUNT(*) FROM DiscoveryAlertSubscriptions WHERE Enabled=1)',
    'discovery_observations': '(SELECT COUNT(*) FROM DiscoveryAlertObservations)',
}
values = query('SELECT ' + ','.join(expressions.values())).split('\t')
assert len(values) == len(expressions), 'Unexpected fixture-count result.'
actual = dict(zip(expressions, map(int, values)))
expected = {
    'users': 17, 'agents': 4, 'properties': fixture_counts['property'], 'searches': fixture_counts['search'],
    'decisions': seed_decisions + (3 if phase == 'changed' else 1),
    'matches': seed_matches + (1 if phase == 'changed' else 0),
    'messages': seed_messages + (1 if phase == 'changed' else 0),
    'reports': 1 if phase == 'changed' else 0,
    'credit_entries': seed_entries + (2 if phase == 'changed' else 1),
    'sum_credits': seed_balance - (3 if phase == 'changed' else 1),
    'archived_properties': 1 if phase == 'changed' else 0,
    'payment_orders': 0,
    'feedback_packages': 1, 'feedback_invitations': 0, 'feedback_ready_buyers': 1,
    'notifications': seed_notices + (6 if phase == 'changed' else 1),
    'discovery_subscriptions': sum('discoveryAlertsEnabled' in row for row in lifecycle),
    'discovery_enabled': sum(bool(row.get('discoveryAlertsEnabled')) for row in lifecycle),
    'discovery_observations': sum(bool(row.get('discoveryNotification')) for row in lifecycle),
    # Prepared incoming/message reads plus one explicit first-read action per
    # activity account; notification reads stay independent of message reads.
    'read_notifications': sum(len(row['actors']) for row in scenarios if row.get('readIncoming'))
        + sum(bool(row.get(field)) for row in scenarios for field in ('propertyMessageRead', 'searchMessageRead')) + 3,
}
for name, value in expected.items():
    assert actual[name] == value, f'Incorrect startup fixture {name}: expected {value}, received {actual[name]}.'

assert query('SELECT COUNT(*) FROM DiscoveryAlertClocks WHERE Id=1') == '1', 'A TEST reset must restore its publication clock before serving.'

# Coordinates are synthetic fixture points in their own municipality, never
# Google-validated addresses. Zero quarter memberships are valid where the
# source has no neighborhood coverage (for example Abádszalók).
assert query("SELECT COUNT(*) FROM Properties WHERE StreetId REGEXP '^street:[0-9a-f]{24}$' AND HouseNumber<>'' AND Position IS NOT NULL AND ST_SRID(Position)=4326 AND GeocodedAt IS NOT NULL AND GeocodingProvider='synthetic-test-fixture' AND GeocodingQuality='SYNTHETIC' AND GeocodingPlaceId LIKE 'synthetic:%' AND GeocodingAddressKey<>''") == str(fixture_counts['property']), 'Every startup property must carry a canonical street and explicitly synthetic owner-scoped point metadata.'
assert query('SELECT COUNT(*) FROM Properties WHERE StreetId IS NOT NULL') == str(fixture_counts['property']), 'Every seeded property must refer to a real postal street.'
assert query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Properties' AND COLUMN_NAME='Street'") == '0', 'Street text must not be duplicated in SQL.'
assert query("SELECT COUNT(*) FROM MatchingLocationAreas WHERE Kind='neighborhood'") == '4308', 'A fixture reset must preserve the imported search boundaries.'
assert query('SELECT COUNT(*) FROM __OtthonraNeighborhoodDataset WHERE Id=1 AND FeatureCount=4308') == '1', 'A fixture reset must preserve the single dataset marker.'
assert query("SELECT COUNT(*) FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND ((TABLE_NAME='Properties' AND COLUMN_NAME IN ('Latitude','Longitude','Neighborhood','NeighborhoodIdsJson')) OR (TABLE_NAME='SearchRequests' AND COLUMN_NAME='LocationIdsJson'))") == '0', 'Fixtures must use the normalized point and membership representation.'
assert query("SELECT COUNT(*) FROM PropertyNeighborhoods pn JOIN Properties p ON p.Id=pn.PropertyId JOIN MatchingLocationAreas a ON a.Id=pn.NeighborhoodId WHERE a.Kind<>'neighborhood' OR NOT ST_Intersects(a.Boundary,p.Position)") == '0', 'Every seeded neighborhood relation must come from the authoritative point and boundary.'
for title, included, excluded in [
    ('Teszt · Vénkerti lakás · szintetikus címpont', 'neighborhood:e8c749e1fc0a306c717ad312', 'neighborhood:f22df415c7b5ea79925e8886'),
    ('Teszt · Sestakerti lakás · szintetikus címpont', 'neighborhood:f22df415c7b5ea79925e8886', 'neighborhood:e8c749e1fc0a306c717ad312'),
]:
    positive = query(f"SELECT COUNT(*) FROM Properties p JOIN PropertyNeighborhoods pn ON pn.PropertyId=p.Id WHERE p.Title='{title}' AND pn.NeighborhoodId='{included}'")
    negative = query(f"SELECT COUNT(*) FROM Properties p JOIN PropertyNeighborhoods pn ON pn.PropertyId=p.Id WHERE p.Title='{title}' AND pn.NeighborhoodId='{excluded}'")
    assert positive == '1', f'Seeded positive polygon membership for {title}: expected 1, received {positive}.'
    assert negative == '0', f'Seeded negative polygon membership for {title}: expected 0, received {negative}.'

history = query('SELECT RevisionId,Version,(AppliedAt IS NOT NULL) FROM __OtthonraTestSeeds ORDER BY RevisionId')
rows = [row.split('\t') for row in history.splitlines()]
expected_revisions = ['ci-fixtures-a'] if phase == 'changed' else ['ci-fixtures-a', 'ci-fixtures-b']
assert [row[0] for row in rows] == expected_revisions, 'Seed history changed or ordinary Production created a marker.'
assert all(len(row) == 3 and row[1] == catalog['version'] and row[2] == '1' for row in rows), 'Invalid seed version or timestamp in history.'
print(f"Embedded fixture database check passed: 17 users, 4 agents, {fixture_counts['property']} properties, {fixture_counts['search']} searches; "
      + ('test changes and first revision recorded.' if phase == 'changed' else 'reset results and two-revision history preserved.'))
