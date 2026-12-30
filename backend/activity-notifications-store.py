"""Actual disposable CI MySQL activity receipts and additive notification migration."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

MODES = {'--prepare-feedback', '--prepare-upgrade', '--verify', '--lifecycle-prepare', '--lifecycle-verify', '--lifecycle-refund-prepare', '--lifecycle-refund-verify', '--lifecycle-alerts-due', '--lifecycle-alerts-verify'}
if (os.environ.get('CI') != 'true' or len(sys.argv) not in (2, 3)
        or not re.fullmatch(r'[a-f0-9]{12,64}', sys.argv[1])
        or len(sys.argv) == 3 and sys.argv[2] not in MODES):
    raise SystemExit('Use only a disposable GitHub CI MySQL container.')
mode = sys.argv[2] if len(sys.argv) == 3 else '--verify'
path = Path('.local/request-lifecycle-fixture.json' if mode.startswith('--lifecycle') else '.local/activity-notifications-fixture.json')
fixture = json.loads(path.read_text())


def guid(value):
    return str(uuid.UUID(value))


def query(sql):
    result = subprocess.run(['docker', 'exec', '--env', 'MYSQL_PWD=ci-only-password', sys.argv[1],
                             'mysql', '--user=otthonra', '--batch', '--skip-column-names',
                             'otthonra_ci', '--execute', sql], capture_output=True, text=True)
    if result.returncode:
        raise SystemExit('The disposable activity database assertion failed; SQL and credentials were not printed.')
    return result.stdout.strip().splitlines()



if mode.startswith('--lifecycle'):
    cases = fixture['cases']
    seller, buyer = guid(fixture['seller']['id']), guid(fixture['buyer']['id'])

    def persist():
        path.write_text(json.dumps(fixture))
        os.chmod(path, 0o600)

    def decision_rows(decision):
        return query("SELECT Id,PropertyId,SearchRequestId,ActorKind,ActorUserId,Liked,Charged,"
                     "DATE_FORMAT(CreatedAt,'%Y-%m-%dT%H:%i:%s.%f') FROM Decisions "
                     f"WHERE Id='{guid(decision)}'")

    if mode == '--lifecycle-prepare':
        # All mutations are confined to explicit, freshly created disposable source GUIDs.
        for key in ['resend', 'blocked', 'late', 'reconsiderLate']:
            source = guid(cases[key]['sent']['decisionId'])
            assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{source}' AND ActorUserId='{seller}' AND Liked=1 AND Charged=2 AND RetiredAt IS NULL") == ['1']
            query(f"UPDATE Decisions SET CreatedAt=UTC_TIMESTAMP(6)-INTERVAL 15 DAY WHERE Id='{source}'")
        for key in ['blocked', 'reconsiderLate']:
            rejection = guid(cases[key]['negative']['decisionId'])
            query(f"UPDATE Decisions SET CreatedAt=UTC_TIMESTAMP(6)-INTERVAL 14 DAY WHERE Id='{rejection}'")
        ids = {guid(row[name]['decisionId']) for row in cases.values() for name in ['sent', 'negative'] if name in row}
        fixture['originalRows'] = {source: decision_rows(source) for source in ids}
        fixture['initialBuyerFeedbackCounter'] = int(query(f"SELECT FeedbackPassCounter FROM Users WHERE Id='{buyer}'")[0])
        persist()
        print('Prepared known expired paid requests and immutable lifecycle source snapshots in the disposable MySQL database.')
        raise SystemExit(0)

    if mode == '--lifecycle-verify':
        for source, expected in fixture['originalRows'].items():
            assert decision_rows(source) == expected, 'A lifecycle command must never rewrite the original judgment, price or creation time.'
        assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261227-contact-request-lifecycle'") == ['1']
        assert query("SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='20261228-decision-reconsideration'") == ['1']
        assert query("SELECT COUNT(*) FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND CONSTRAINT_NAME='CK_DecisionChangeReceipt_Action' AND CHECK_CLAUSE LIKE '%reconsider%'") == ['1']
        current = query("SELECT COUNT(*) FROM (SELECT PropertyId,SearchRequestId,ActorKind FROM Decisions WHERE RetiredAt IS NULL "
                        "GROUP BY PropertyId,SearchRequestId,ActorKind HAVING COUNT(*)>1) duplicate_current")
        assert current == ['0']
        assert query("SELECT COUNT(*) FROM Decisions WHERE CurrentSlot IS NOT NULL AND RetiredAt IS NOT NULL OR CurrentSlot IS NULL AND RetiredAt IS NULL") == ['0']
        for receipt in fixture['changes']:
            actor, source, request = (guid(receipt[name]) for name in ['actorUserId', 'sourceDecisionId', 'requestId'])
            created = guid(receipt['createdDecisionId']) if receipt['createdDecisionId'] else 'NULL'
            action = receipt['action']
            assert action in ['resend', 'accept', 'release', 'reconsider']
            assert query(f"SELECT ActorUserId,SourceDecisionId,Action,IFNULL(CreatedDecisionId,'NULL') FROM DecisionChangeReceipts WHERE Id='{request}'") == [f'{actor}\t{source}\t{action}\t{created}']
            assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{source}' AND RetiredAt IS NOT NULL AND CurrentSlot IS NULL") == ['1']
            if created != 'NULL':
                assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{created}' AND RetiredAt IS NULL AND CurrentSlot=1 AND Liked=1") == ['1']
                charge = int(query(f"SELECT Charged FROM Decisions WHERE Id='{created}'")[0])
                assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE DecisionId='{created}'") == ['1' if charge else '0']
                if charge:
                    assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE DecisionId='{created}' AND Amount={-charge}") == ['1']
        for key in ['resend', 'late']:
            source = guid(cases[key]['sent']['decisionId'])
            assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE RefundedDecisionId='{source}' AND Amount=2") == ['1']
        blocked = guid(cases['blocked']['sent']['decisionId'])
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE RefundedDecisionId='{blocked}'") == ['0'], 'A response in its original round must still suppress its original refund after release.'
        for source in [guid(row['sent']['decisionId']) for row in cases.values() if 'sent' in row]:
            assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE DecisionId='{source}'") == ['1' if source != guid(cases['accept']['sent']['decisionId']) else '0']
        reconsidered = cases['reconsider']['reconsidered']
        sent = guid(reconsidered['decisionId'])
        assert query(f"SELECT Liked,Charged FROM Decisions WHERE Id='{sent}' AND RetiredAt IS NULL") == ['1\t2']
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE DecisionId='{sent}' AND Amount=-2") == ['1']
        late = guid(cases['reconsiderLate']['reconsidered']['decisionId'])
        assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{late}' AND RetiredAt IS NULL AND Liked=1 AND Charged=0") == ['1']
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE RefundedDecisionId='{guid(cases['reconsiderLate']['sent']['decisionId'])}'") == ['0'], 'Reconsidering later cannot invent a refund for an originally timely answered request.'
        assert len(set(fixture['review']['firstPage'] + fixture['review']['secondPage'])) == 52
        review = guid(fixture['review']['search']['id'])
        assert query(f"SELECT COUNT(*) FROM Decisions WHERE SearchRequestId='{review}' AND ActorKind='search' AND Liked=0 AND RetiredAt IS NULL") == ['51']
        assert int(query(f"SELECT FeedbackPassCounter FROM Users WHERE Id='{buyer}'")[0]) == fixture['initialBuyerFeedbackCounter'], 'Releasing and passing an already judged pair must not inflate feedback sampling.'
        for owner in ['seller', 'buyer']:
            owner_id = guid(fixture[owner]['id'])
            assert query(f"SELECT Credits FROM Users WHERE Id='{owner_id}'") == [str(fixture['finalCredits'][owner])]
        print('Lifecycle MySQL audit: immutable original rows, nullable current-slot uniqueness, receipt binding, original ledger/refunds, rejected paging and first-judgment-only sampling passed.')
        raise SystemExit(0)

    if mode == '--lifecycle-refund-prepare':
        row = cases['blocked']
        prop, search = guid(row['property']['id']), guid(row['search']['id'])
        fresh = guid(row['renewed']['decisionId'])
        assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{fresh}' AND RetiredAt IS NULL AND Charged=2 AND RefundedAt IS NULL") == ['1']
        # Move the complete known pair timeline back together, preserving ordering.
        query(f"UPDATE Decisions SET CreatedAt=CreatedAt-INTERVAL 15 DAY, RetiredAt=CASE WHEN RetiredAt IS NULL THEN NULL ELSE RetiredAt-INTERVAL 15 DAY END WHERE PropertyId='{prop}' AND SearchRequestId='{search}'")
        assert query(f"SELECT COUNT(*) FROM Decisions old JOIN Decisions fresh ON fresh.Id='{fresh}' WHERE old.Id='{guid(row['negative']['decisionId'])}' AND old.RetiredAt<fresh.CreatedAt") == ['1']
        persist()
        print('Moved one complete disposable request timeline back while preserving earlier-round response retirement before the fresh request.')
        raise SystemExit(0)

    if mode == '--lifecycle-refund-verify':
        old, fresh = guid(cases['blocked']['sent']['decisionId']), guid(cases['blocked']['renewed']['decisionId'])
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE RefundedDecisionId='{old}'") == ['0']
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE RefundedDecisionId='{fresh}' AND Amount=2") == ['1']
        assert query(f"SELECT COUNT(*) FROM UserNotifications WHERE DecisionId='{fresh}' AND Kind='like_refund'") == ['1']
        assert query(f"SELECT COUNT(*) FROM CreditEntries WHERE DecisionId='{fresh}' AND Amount=-2") == ['1']
        assert query(f"SELECT COUNT(*) FROM Decisions WHERE Id='{fresh}' AND Liked=1 AND Charged=2 AND RefundedAt IS NOT NULL AND RetiredAt IS NULL") == ['1']
        print('Lifecycle MySQL fresh-round refund: old rejected response still protects its original round, while the cleared response cannot poison the new round refund.')
        raise SystemExit(0)

    if mode == '--lifecycle-alerts-due':
        search = guid(fixture['alerts']['search']['id'])
        if 'subscriptionId' not in fixture['alerts']:
            prop = guid(fixture['alerts']['property']['id'])
            assert int(query(f"SELECT COUNT(*) FROM DiscoveryAlertChanges WHERE PropertyId='{prop}'")[0]) >= 1, 'A committed new property must leave a durable discovery outbox row'
        rows = query(f"SELECT Id FROM DiscoveryAlertSubscriptions WHERE UserId='{buyer}' AND SearchRequestId='{search}'")
        assert len(rows) == 1
        subscription = guid(rows[0])
        query(f"UPDATE DiscoveryAlertSubscriptions SET NextCheckAt=UTC_TIMESTAMP(6)-INTERVAL 1 SECOND WHERE Id='{subscription}'")
        fixture['alerts']['subscriptionId'] = subscription
        persist()
        print('Made only the known disposable discovery subscription due for its explicit authenticated test check.')
        raise SystemExit(0)

    if mode == '--lifecycle-alerts-verify':
        alert = fixture['alerts']
        subscription, epoch = query(f"SELECT Id,Epoch FROM DiscoveryAlertSubscriptions WHERE Id='{guid(alert['subscriptionId'])}' AND UserId='{buyer}' AND Enabled=0")[0].split('\t')
        prop, search = guid(alert['property']['id']), guid(alert['search']['id'])
        assert query(f"SELECT COUNT(*) FROM DiscoveryAlertObservations WHERE SubscriptionId='{subscription}' AND Epoch='{guid(epoch)}'") == ['1']
        assert query(f"SELECT CounterpartId FROM DiscoveryAlertObservations WHERE SubscriptionId='{subscription}' AND Epoch='{guid(epoch)}'") == [prop]
        assert query(f"SELECT COUNT(*) FROM UserNotifications WHERE UserId='{buyer}' AND Kind='discovery_available' AND EntityId='{search}'") == ['1']
        notice = guid(alert['notice']['id'])
        result = query(f"SELECT EntityKind,EntityId,IFNULL(DecisionId,'NULL'),IFNULL(FeedbackPackageId,'NULL'),DATE_FORMAT(ReadAt,'%Y-%m-%dT%H:%i:%s.%f') FROM UserNotifications WHERE Id='{notice}'")
        assert len(result) == 1
        kind, entity, decision, package, read_at = result[0].split('\t')
        assert (kind, entity, decision, package) == ('search', search, 'NULL', 'NULL')
        assert read_at.rstrip('0').rstrip('.') == alert['notice']['readAt'].rstrip('Z').rstrip('0').rstrip('.')
        print('Discovery alert MySQL audit: one owner-scoped subscription/epoch, one observed new counterpart, deduplicated private target and preserved read receipt after unsubscribe passed.')
        raise SystemExit(0)


sender, recipient = guid(fixture['sender']['id']), guid(fixture['recipient']['id'])
owners = [guid(owner['id']) for owner in fixture['owners']]
owner_sql = ','.join("'" + owner + "'" for owner in owners)
version = '20261119-account-activity-notifications'
visits_version = '20261127-notification-menu-visits'
messages_version = '20261212-conversation-message-read-state'

if mode == '--prepare-feedback':
    p2, search = guid(fixture['p2']['id']), guid(fixture['searchC']['id'])
    rows = query(f"SELECT Id FROM Decisions WHERE ActorUserId='{sender}' AND ActorKind='property' AND PropertyId='{p2}' AND SearchRequestId='{search}' AND Liked=TRUE AND Charged=2")
    assert len(rows) == 1, 'Only the known disposable unanswered paid like may be aged.'
    decision = guid(rows[0])
    query(f"UPDATE Users SET FeedbackPassCounter=19 WHERE Id='{sender}'; UPDATE Decisions SET CreatedAt=UTC_TIMESTAMP(6)-INTERVAL 15 DAY WHERE Id='{decision}'")
    fixture['deletedDecisionId'] = decision
    path.write_text(json.dumps(fixture))
    os.chmod(path, 0o600)
    print('Prepared one disposable feedback sample and one known 14-day unanswered paid like.')
    raise SystemExit(0)

if mode == '--prepare-upgrade':
    # Stop the owned CI API before this destructive, immediately-previous-schema fixture.
    # The actual legacy refund keeps its ID, text, first ReadAt, FK and unique receipt.
    query("DELETE FROM EmailOutbox WHERE NotificationId IN (SELECT Id FROM UserNotifications WHERE Kind NOT IN ('like_refund','feedback_refund')); "
          "DELETE FROM UserNotifications WHERE Kind NOT IN ('like_refund','feedback_refund'); "
          "ALTER TABLE UserNotifications DROP INDEX IX_UserNotifications_UserId_EventKey, "
          "DROP INDEX IX_UserNotifications_UserId_ReadAt_CreatedAt, "
          "DROP COLUMN EventKey, DROP COLUMN EntityKind, DROP COLUMN EntityId, "
          "DROP COLUMN PropertyId, DROP COLUMN SearchRequestId, DROP COLUMN MatchId; "
          "ALTER TABLE Users DROP COLUMN NotificationLastVisitAt; "
          "DROP TABLE IF EXISTS __OtthonraNotificationBackfills; "
          f"DELETE FROM __OtthonraSchemaVersions WHERE Version IN ('{version}','{visits_version}')")
    legacy = fixture['legacyRefund']
    rows = query(f"SELECT Id,DecisionId,DATE_FORMAT(ReadAt,'%Y-%m-%dT%H:%i:%s.%f') FROM UserNotifications WHERE Id='{guid(legacy['id'])}' AND UserId='{sender}'")
    assert len(rows) == 1 and rows[0].split('\t')[1] == guid(legacy['decisionId'])
    assert rows[0].split('\t')[2] != 'NULL', 'Previous-schema fixture must retain a read legacy refund.'
    print('Prepared previous notification schema without menu visits while preserving legacy refund ID, foreign key and first-read timestamp.')
    raise SystemExit(0)

columns = query("SELECT COLUMN_NAME,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='UserNotifications' AND COLUMN_NAME IN ('EventKey','EntityKind','EntityId','PropertyId','SearchRequestId','MatchId') ORDER BY COLUMN_NAME")
assert columns == [name + '\tYES' for name in ['EntityId', 'EntityKind', 'EventKey', 'MatchId', 'PropertyId', 'SearchRequestId']]
for name, expected in [
    ('IX_UserNotifications_UserId_EventKey', '0\tUserId,EventKey'),
    ('IX_UserNotifications_UserId_ReadAt_CreatedAt', '1\tUserId,ReadAt,CreatedAt'),
    ('IX_UserNotifications_UserId_CreatedAt', '1\tUserId,CreatedAt'),
]:
    assert query(f"SELECT NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='UserNotifications' AND INDEX_NAME='{name}' GROUP BY NON_UNIQUE") == [expected]
assert query(f"SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='{version}'") == ['1']
assert query(f"SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='{visits_version}'") == ['1']
assert query(f"SELECT COUNT(*) FROM __OtthonraSchemaVersions WHERE Version='{messages_version}'") == ['1']
assert query("SELECT COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Messages' AND COLUMN_NAME='ReadAt'") == ['datetime(6)\tYES']
assert query("SELECT NON_UNIQUE,GROUP_CONCAT(COLUMN_NAME ORDER BY SEQ_IN_INDEX) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Messages' AND INDEX_NAME='IX_Messages_MatchId_ReadAt_SenderId' GROUP BY NON_UNIQUE") == ['1\tMatchId,ReadAt,SenderId']
assert query("SELECT COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='Users' AND COLUMN_NAME='NotificationLastVisitAt'") == ['datetime(6)\tYES']
for owner in owners:
    rows = query(f"SELECT COUNT(*) FROM UserNotifications n JOIN Users u ON u.Id=n.UserId WHERE u.Id='{owner}' AND (u.NotificationLastVisitAt IS NULL OR n.CreatedAt>u.NotificationLastVisitAt)")
    assert rows == [str(fixture['snapshots'][owner]['newCount'])], 'The menu badge must reflect the persisted visit boundary, independently of ReadAt.'
    for chat in fixture['snapshots'][owner]['conversations']:
        match = guid(chat['id'])
        assert query(f"SELECT COUNT(*) FROM Messages WHERE MatchId='{match}' AND SenderId<>'{owner}' AND ReadAt IS NULL") == [str(chat['unread'])], 'Conversation unread counts must come from persisted recipient read state.'
        for message in chat['messages']:
            message_id = guid(message['id'])
            rows = query(f"SELECT SenderId,IFNULL(DATE_FORMAT(ReadAt,'%Y-%m-%dT%H:%i:%s.%f'),'NULL') FROM Messages WHERE Id='{message_id}' AND MatchId='{match}'")
            assert len(rows) == 1
            sender_id, read_at = rows[0].split('\t')
            assert sender_id == guid(message['senderId'])
            if message['readAt'] is None:
                assert read_at == 'NULL', 'A notification upgrade or restart must not acknowledge unread messages.'
            else:
                assert read_at.rstrip('0').rstrip('.') == message['readAt'].rstrip('Z').rstrip('0').rstrip('.'), 'Message first-read receipts must survive unchanged.'
if 'persistedVisit' in fixture:
    receipt = fixture['persistedVisit']
    rows = query(f"SELECT DATE_FORMAT(NotificationLastVisitAt,'%Y-%m-%dT%H:%i:%s.%f') FROM Users WHERE Id='{guid(receipt['ownerId'])}'")
    assert len(rows) == 1 and rows[0].rstrip('0').rstrip('.') == receipt['visitedAt'].rstrip('Z').rstrip('0').rstrip('.'), 'An ordinary restart must not reset the last menu visit.'
assert query(f"SELECT COUNT(*) FROM __OtthonraNotificationBackfills WHERE Version LIKE '{version}:%'")[0] != '0'
assert query("SELECT COUNT(*) FROM (SELECT UserId,EventKey FROM UserNotifications WHERE EventKey IS NOT NULL GROUP BY UserId,EventKey HAVING COUNT(*)<>1) duplicates") == ['0']
assert query(f"SELECT COUNT(*) FROM UserNotifications WHERE UserId IN ({owner_sql}) AND Kind NOT IN ('like_refund','feedback_refund') AND (DecisionId IS NOT NULL OR FeedbackPackageId IS NOT NULL)") == ['0'], 'Generic activities cannot consume unique legacy refund source keys.'

# Derive receipts from their real source rows, independent of notification paging/order/IDs.
expected = []
for row in query(f"SELECT d.Id,CASE WHEN d.ActorKind='property' THEN s.OwnerId ELSE p.OwnerId END FROM Decisions d JOIN Properties p ON p.Id=d.PropertyId JOIN SearchRequests s ON s.Id=d.SearchRequestId WHERE d.Liked=TRUE AND (p.OwnerId IN ({owner_sql}) OR s.OwnerId IN ({owner_sql}))"):
    source, owner = row.split('\t')
    if owner in owners:
        expected.append((owner, 'incoming_like:' + source))
for row in query(f"SELECT m.Id,p.OwnerId,s.OwnerId FROM Matches m JOIN Properties p ON p.Id=m.PropertyId JOIN SearchRequests s ON s.Id=m.SearchRequestId WHERE p.OwnerId IN ({owner_sql}) OR s.OwnerId IN ({owner_sql})"):
    source, seller, buyer = row.split('\t')
    expected.extend((owner, 'match_created:' + source) for owner in [seller, buyer] if owner in owners)
for row in query(f"SELECT msg.Id,CASE WHEN msg.SenderId=p.OwnerId THEN s.OwnerId ELSE p.OwnerId END FROM Messages msg JOIN Matches m ON m.Id=msg.MatchId JOIN Properties p ON p.Id=m.PropertyId JOIN SearchRequests s ON s.Id=m.SearchRequestId WHERE p.OwnerId IN ({owner_sql}) OR s.OwnerId IN ({owner_sql})"):
    source, owner = row.split('\t')
    if owner in owners:
        expected.append((owner, 'message_received:' + source))
for row in query(f"SELECT i.Id,p.OwnerId FROM FeedbackInvitations i JOIN FeedbackPackages p ON p.Id=i.PackageId WHERE p.OwnerId IN ({owner_sql}) AND i.AnsweredAt IS NOT NULL AND i.Reason IS NOT NULL AND i.Reason<>'decline'"):
    source, owner = row.split('\t')
    expected.append((owner, 'feedback_received:' + source))
for row in query(f"SELECT Id,UserId FROM CreditEntries WHERE UserId IN ({owner_sql}) AND Amount>0 AND RefundedDecisionId IS NULL AND RefundedFeedbackPackageId IS NULL"):
    source, owner = row.split('\t')
    expected.append((owner, 'credit_added:' + source))
for row in query(f"SELECT Id,OwnerId,ReceivedCount>=Size,RefundedAt IS NOT NULL FROM FeedbackPackages WHERE OwnerId IN ({owner_sql})"):
    source, owner, complete, expired = row.split('\t')
    if complete == '1':
        expected.append((owner, 'feedback_completed:' + source))
    if expired == '1':
        expected.append((owner, 'feedback_expired:' + source))
for row in query(f"SELECT Id,ActorUserId FROM Decisions WHERE ActorUserId IN ({owner_sql}) AND RefundedAt IS NOT NULL"):
    source, owner = row.split('\t')
    expected.append((owner, 'like_refund:' + source))
for row in query(f"SELECT Id,OwnerId FROM FeedbackPackages WHERE OwnerId IN ({owner_sql}) AND RefundedCredits>0"):
    source, owner = row.split('\t')
    expected.append((owner, 'feedback_refund:' + source))
actual = [tuple(row.split('\t')) for row in query(f"SELECT UserId,EventKey FROM UserNotifications WHERE UserId IN ({owner_sql})")]
assert sorted(actual) == sorted(expected), 'Every source event needs exactly one receipt for each eligible owner, including deleted-profile history.'
assert len(expected) >= 10, 'Integration scenario must exercise multiple event families.'

legacy = fixture['legacyRefund']
read = query(f"SELECT DATE_FORMAT(ReadAt,'%Y-%m-%dT%H:%i:%s.%f'),DecisionId,EventKey FROM UserNotifications WHERE Id='{guid(legacy['id'])}' AND UserId='{sender}'")
assert len(read) == 1
at, source, key = read[0].split('\t')
assert at.rstrip('0').rstrip('.') == legacy['readAt'].rstrip('Z').rstrip('0').rstrip('.')
assert source == guid(legacy['decisionId']) and key == 'like_refund:' + source
print('Activity MySQL store: owner/source unique receipts, privacy-safe target columns, read index, bounded backfill marker and preserved legacy refund/read state passed.')
