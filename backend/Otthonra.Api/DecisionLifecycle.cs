using System.Data;
using System.Security.Claims;
using Microsoft.EntityFrameworkCore;

namespace Otthonra.Api;

public sealed record DecisionChangeInput(string Action, Guid RequestId);

/// <summary>Pair-locked append-only judgments and explicit idempotent lifecycle transitions.</summary>
public static class DecisionLifecycle
{
    public const string ActionConstraint = "CK_DecisionChangeReceipt_Action";
    public const string ActionSql = "`Action` IN ('resend','accept','release','reconsider')";
    public static RouteGroupBuilder MapDecisionLifecycle(this RouteGroupBuilder api)
    {
        api.MapPost("/decisions", (DecisionInput input, AppDb db, ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
            ExecuteAsync(input, db, principal, clock, ct));
        api.MapPost("/decisions/{id:guid}/change", async (Guid id, DecisionChangeInput input, AppDb db,
            ClaimsPrincipal principal, TimeProvider clock, CancellationToken ct) =>
        {
            if (input.RequestId == Guid.Empty || input.Action is not ("resend" or "accept" or "release" or "reconsider"))
                throw new ApiException(400, "Érvénytelen döntésmódosítás.");
            var source = await db.Decisions.IgnoreQueryFilters().AsNoTracking()
                .SingleOrDefaultAsync(row => row.Id == id && row.ActorUserId == principal.UserId(), ct)
                ?? throw new ApiException(404, "A döntés nem található.");
            return await ExecuteAsync(new DecisionInput(source.PropertyId, source.SearchRequestId, input.Action != "release"),
                db, principal, clock, ct, input, id);
        });
        return api;
    }

    public static void ValidateChange(Decision source, Decision? opposite, string action, DateTime now)
    {
        if (source.RetiredAt is not null) throw new ApiException(409, "A döntés már nem aktuális.");
        if (action == "resend")
        {
            if (!source.Liked || LikeRefundPolicy.Deadline(source) > now)
                throw new ApiException(409, "Csak lejárt kérelmet küldhetsz újra.");
            if (opposite is { Liked: false }) throw new ApiException(409, "Az elutasítást előbb a másik félnek kell feloldania.");
        }
        else if (action == "accept")
        {
            if (source.Liked || opposite is not { Liked: true } || LikeRefundPolicy.Deadline(opposite) <= now)
                throw new ApiException(409, "Ezt a kérelmet már nem fogadhatod el innen.");
        }
        else if (action == "reconsider")
        {
            // Explicit reconsideration is a new positive judgment, not a
            // release followed by a separately billed/unlocked decision.
            if (source.Liked) throw new ApiException(409, "Csak korábban elutasított ajánlatnál gondolhatod meg magad.");
        }
        else if (action == "release")
        {
            if (source.Liked || opposite is { Liked: true } && LikeRefundPolicy.Deadline(opposite) > now)
                throw new ApiException(409, "A még érvényes kérelmet elfogadhatod, a döntést lejárat után oldhatod fel.");
        }
        else throw new ApiException(400, "Érvénytelen döntésmódosítás.");
    }

    public static void ValidateExpectedIncoming(DecisionInput input, Decision? prior, Decision? incoming,
        string actorKind, Guid counterpartId, DateTime now)
    {
        if (input.ExpectedIncomingDecisionId is not Guid expected) return;
        var incomingKind = actorKind == "property" ? "search" : actorKind == "search" ? "property" : null;
        if (expected == Guid.Empty || prior is not null || incoming is null || incoming.Id != expected
            || incoming.ActorKind != incomingKind || incoming.ActorUserId != counterpartId || !incoming.Liked
            || incoming.PropertyId != input.PropertyId || incoming.SearchRequestId != input.SearchRequestId
            || incoming.RetiredAt is not null || LikeRefundPolicy.Deadline(incoming) <= now)
            throw new ApiException(409, "Ez a kapcsolatfelvételi kérelem már nem válaszolható meg. Frissítsd az oldalt.", "incoming_request_unavailable");
    }

    private static async Task<IResult> ExecuteAsync(DecisionInput input, AppDb db, ClaimsPrincipal principal,
        TimeProvider clock, CancellationToken cancellationToken, DecisionChangeInput? change = null, Guid? sourceId = null)
    {
    var uid = principal.UserId();
    var propertyOwnerId = await db.Properties.AsNoTracking().Where(p => p.Id == input.PropertyId).Select(p => (Guid?)p.OwnerId).SingleOrDefaultAsync(cancellationToken)
        ?? throw new ApiException(404, "Az ingatlan nem található.");
    var searchOwnerId = await db.SearchRequests.AsNoTracking().Where(s => s.Id == input.SearchRequestId).Select(s => (Guid?)s.OwnerId).SingleOrDefaultAsync(cancellationToken)
        ?? throw new ApiException(404, "A keresés nem található.");
    await using var tx = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted);
    // Account locks precede pair locks, including the notification recipient's FK lock.
    // Stable ordering also keeps reciprocal likes and feedback answers deadlock-free.
    var pairUsers = await ActivityNotifications.LockUsersAsync(db, new[] { uid, propertyOwnerId, searchOwnerId }, cancellationToken);
    var user = pairUsers.Single(row => row.Id == uid);
    var p = (await db.Properties.FromSqlInterpolated($"SELECT * FROM `Properties` WHERE `Id` = {input.PropertyId} FOR UPDATE").ToListAsync()).SingleOrDefault() ?? throw new ApiException(404, "Az ingatlan nem található.");
    var s = (await db.SearchRequests.FromSqlInterpolated($"SELECT * FROM `SearchRequests` WHERE `Id` = {input.SearchRequestId} FOR UPDATE").ToListAsync()).SingleOrDefault() ?? throw new ApiException(404, "A keresés nem található.");
    if (p.OwnerId != propertyOwnerId || s.OwnerId != searchOwnerId) throw new ApiException(409, "A profil közben megváltozott. Frissítsd az oldalt.");
    var kind = user.ActiveKind;
    var ownsActive = kind == "property" && p.OwnerId == uid && user.ActiveEntityId == p.Id || kind == "search" && s.OwnerId == uid && user.ActiveEntityId == s.Id;
    if (!ownsActive) throw new ApiException(403, "A döntéshez előbb aktiváld a saját ingatlanodat vagy keresésedet.");
    var directListing = change is not null || PublicListingContext.IsDirectDecision(input.ListingKey, kind, p, s);
    var counterpartId = kind == "property" ? s.OwnerId : p.OwnerId;
    var counterpartType = pairUsers.Single(owner => owner.Id == counterpartId).AccountType;
    if (!AccountTypes.CanInteract(user.AccountType, counterpartType))
        throw new ApiException(400, "Ingatlanközvetítők egymás profiljára nem adhatnak visszajelzést.");
    // The pair is locked and its unique actor-kind key permits at most two
    // decisions. Reuse this one lookup for replay and reciprocal interest.
    var pairDecisions = await db.Decisions.Where(x => x.PropertyId == p.Id && x.SearchRequestId == s.Id).ToArrayAsync(cancellationToken);
    var prior = pairDecisions.SingleOrDefault(x => x.ActorKind == kind);

    var now = NotificationVisits.Normalize(clock.GetUtcNow().UtcDateTime);
    // Email confirmation names the exact incoming request displayed to the user.
    // Recheck it under the same owner/pair locks before replay, retirement or billing.
    ValidateExpectedIncoming(input, prior, pairDecisions.SingleOrDefault(row => row.ActorKind != kind), kind!, counterpartId, now);
    Decision? source = null;
    if (change is not null && sourceId is Guid changingId)
    {
        var receipt = await db.DecisionChangeReceipts.SingleOrDefaultAsync(row => row.Id == change.RequestId, cancellationToken);
        if (receipt is not null)
        {
            if (receipt.ActorUserId != uid || receipt.SourceDecisionId != changingId || receipt.Action != change.Action)
                throw new ApiException(409, "Ez a műveleti azonosító már más kéréshez tartozik.");
            var created = receipt.CreatedDecisionId is Guid createdId
                ? await db.Decisions.IgnoreQueryFilters().SingleAsync(row => row.Id == createdId, cancellationToken) : null;
            var oldMatch = await db.Matches.SingleOrDefaultAsync(row => row.PropertyId == p.Id && row.SearchRequestId == s.Id, cancellationToken);
            var oldMatchReceipt = oldMatch is null ? null : await DecisionMatchReceipt(db, oldMatch, p, s, user, pairUsers, cancellationToken);
            await tx.CommitAsync(cancellationToken);
            return Results.Ok(new { matchId = oldMatch?.Id, match = oldMatchReceipt, recorded = false, matchCreated = false,
                charged = 0, credits = user.Credits, feedbackPrompt = (object?)null,
                activity = (DecisionActivityReceipt?)null, notificationSummary = (NotificationSummaryReceipt?)null,
                sourceDecisionId = changingId, decisionId = created?.Id, myDecision = created is null ? null : created.Liked ? "liked" : "passed",
                decidedAt = created?.CreatedAt, myDecisionAt = created?.CreatedAt, action = receipt.Action,
                hasRejected = await HasRejectedAsync(db, user, cancellationToken) });
        }
        source = await db.Decisions.IgnoreQueryFilters().SingleOrDefaultAsync(row => row.Id == changingId
            && row.ActorUserId == uid && row.ActorKind == kind && row.PropertyId == p.Id && row.SearchRequestId == s.Id, cancellationToken)
            ?? throw new ApiException(404, "A döntés nem található.");
        if (source.RetiredAt is not null || prior?.Id != source.Id)
            throw new ApiException(409, "A döntés közben megváltozott. Frissítsd az oldalt.");
        var opposite = pairDecisions.SingleOrDefault(row => row.ActorKind != kind);
        ValidateChange(source, opposite, change.Action, now);
        if (p.Archived || s.Archived) throw new ApiException(404, "A profil már nem érhető el.");
        if (p.Paused || s.Paused) throw new ApiException(409, "Ez a hirdetés jelenleg szünetel.", "listing_paused");
        if (await PublicListingConnections.HasConnectionAsync(db, p, s, cancellationToken))
            throw new ApiException(409, "Ezzel a profillal már kapcsolatban vagytok.");
        source.RetiredAt = now;
        // Flush the old current-slot UPDATE before inserting its replacement;
        // both saves remain inside this one pair-locked outer transaction.
        await db.SaveChangesAsync(cancellationToken);
        prior = null;
        if (change.Action == "release")
        {
            db.DecisionChangeReceipts.Add(new DecisionChangeReceipt { Id = change.RequestId, ActorUserId = uid,
                SourceDecisionId = source.Id, Action = change.Action, CreatedAt = now });
            await db.SaveChangesAsync(cancellationToken);
            var releasedActivity = await CurrentActivityAsync(db, user, p, s, now, cancellationToken);
            await tx.CommitAsync(cancellationToken);
            return Results.Ok(new { matchId = (Guid?)null, match = (object?)null, recorded = true, matchCreated = false,
                charged = 0, credits = user.Credits, feedbackPrompt = (object?)null, activity = releasedActivity,
                notificationSummary = (NotificationSummaryReceipt?)null, sourceDecisionId = source.Id,
                decisionId = (Guid?)null, myDecision = (string?)null, decidedAt = (DateTime?)null, myDecisionAt = (DateTime?)null, action = change.Action,
                hasRejected = await HasRejectedAsync(db, user, cancellationToken) });
        }
        input = input with { Liked = true };
    }

    if (prior is not null)
    {
        if (prior.Liked != input.Liked) throw new ApiException(409, "Ezt a párost már elbíráltad. A döntés végleges.");
        var previousMatch = await db.Matches.SingleOrDefaultAsync(x => x.PropertyId == p.Id && x.SearchRequestId == s.Id);
        var previousPrompt = await SellerFeedback.PendingAsync(db, uid, clock.GetUtcNow().UtcDateTime, cancellationToken);
        var previousReceipt = previousMatch is null ? null : await DecisionMatchReceipt(db, previousMatch, p, s, user, pairUsers, cancellationToken);
        await tx.CommitAsync(); return Results.Ok(new { matchId = previousMatch?.Id, match = previousReceipt, recorded = false, matchCreated = false, charged = 0, credits = user.Credits, feedbackPrompt = previousPrompt,
            activity = (DecisionActivityReceipt?)null, notificationSummary = (NotificationSummaryReceipt?)null,
            decisionId = prior.Id, myDecision = prior.Liked ? "liked" : "passed", myDecisionAt = prior.CreatedAt, decidedAt = prior.CreatedAt });
    }
    if (p.Paused || s.Paused) throw new ApiException(409, "Ez a hirdetés jelenleg szünetel.", "listing_paused");
    if (p.OwnerId == s.OwnerId) throw new ApiException(400, "Saját ingatlanod és saját keresésed között nem hozhatsz létre érdeklődést.");
    // Both participants' account rows are already locked. Cross-profile
    // decisions by either side therefore serialize with the same owner pair;
    // checking after immutable replay prevents a second connection without
    // adding denormalized owner columns or weakening accepted receipts.
    if (await PublicListingConnections.HasConnectionAsync(db, p, s, cancellationToken))
        throw new ApiException(409, "Ezzel a hirdetővel ehhez az ingatlanhoz vagy kereséshez már kapcsolatban vagytok. Nyisd meg a meglévő kapcsolatot.");
    var evaluation = await MatchingPairEvaluation.EvaluateAsync(db, p, s,
        sellerPerspective: kind == "property", includeReasons: false, cancellationToken: cancellationToken);
    if (!evaluation.Eligible) throw new ApiException(400, "Az ingatlan helyszíne vagy típusa nem felel meg az aktív keresésnek.");
    if (!evaluation.IsExact && !directListing)
    {
        if (await RecommendationFeed.HasExactUnseenAsync(db, user, cancellationToken))
            throw new ApiException(400, "Előbb nézd végig a teljes egyezésű találatokat.");
    }
    var charge = AccountTypes.DecisionCost(user.AccountType, kind, input.Liked);
    if (user.Credits < charge) throw new ApiException(402, "Nincs elegendő kredited az ajánláshoz.");
    var decision = new Decision { PropertyId = p.Id, SearchRequestId = s.Id, ActorKind = kind!, ActorUserId = uid, Liked = input.Liked, Charged = charge, CreatedAt = now };
    db.Decisions.Add(decision);
    if (charge > 0) { user.Credits -= charge; db.CreditEntries.Add(new CreditEntry { UserId = uid, Amount = -charge, Description = kind == "search" ? "Ingatlan kedvelése közvetítőként" : "Ingatlan ajánlása egy keresőnek", DecisionId = decision.Id }); }
    Match? match = null;
    var oppositeLike = pairDecisions.SingleOrDefault(row => row.RetiredAt == null && row.ActorKind != kind && row.Liked);
    if (input.Liked && oppositeLike is not null)
    {
        match = new Match { PropertyId = p.Id, SearchRequestId = s.Id };
        match.CreatedAt = NotificationVisits.Normalize(match.CreatedAt);
        db.Matches.Add(match);
    }
    var judgedBefore = kind == "search" && !input.Liked && await db.Decisions.IgnoreQueryFilters().AnyAsync(row =>
        row.PropertyId == p.Id && row.SearchRequestId == s.Id && row.ActorKind == kind, cancellationToken);
    var feedbackPrompt = kind == "search" && !input.Liked && !judgedBefore
        ? await SellerFeedback.OnPassAsync(db, user, p, decision, now, cancellationToken)
        : await SellerFeedback.PendingAsync(db, uid, now, cancellationToken);
    if (change is not null) db.DecisionChangeReceipts.Add(new DecisionChangeReceipt { Id = change.RequestId,
        ActorUserId = uid, SourceDecisionId = source!.Id, Action = change.Action, CreatedDecisionId = decision.Id, CreatedAt = now });
    await db.SaveChangesAsync(cancellationToken);
    var matchReceipt = match is null ? null : await DecisionMatchReceipt(db, match, p, s, user, pairUsers, cancellationToken, evaluation);
    // Return only counters affected by this write. Unrelated ordinary decisions
    // issue no activity/notification count query and never load other profiles.
    var answeredIncoming = oppositeLike?.ActorUserId == counterpartId;
    DecisionActivityReceipt? activity = null;
    if (answeredIncoming || match is not null)
    {
        var pendingCounts = answeredIncoming ? await IncomingLikes.Awaiting(db, user).GroupBy(_ => 1)
            .Select(group => new { Total = group.Count(), Unseen = group.Count(row => row.Decision.RecipientSeenAt == null && row.Decision.CreatedAt > now.AddDays(-LikeRefundPolicy.ResponseDays)) })
            .SingleOrDefaultAsync(cancellationToken) : null;
        var activeId = kind == "property" ? p.Id : s.Id;
        var matchCounts = match is null ? null : await db.Matches.AsNoTracking()
            .Where(row => kind == "property" && row.PropertyId == activeId || kind == "search" && row.SearchRequestId == activeId)
            .GroupBy(_ => 1).Select(group => new { Total = group.Count(),
                Unseen = group.Count(row => kind == "property" ? row.SellerSeenAt == null : row.BuyerSeenAt == null) })
            .SingleOrDefaultAsync(cancellationToken);
        activity = new(kind!, activeId, answeredIncoming ? pendingCounts?.Total ?? 0 : null,
            match is null ? null : matchCounts?.Unseen ?? 0,
            answeredIncoming ? pendingCounts?.Unseen ?? 0 : null, match is null ? null : matchCounts?.Total ?? 0);
    }
    var notificationSummary = match is null ? null : await DecisionNotificationSummary(db, user, cancellationToken);
    await tx.CommitAsync(cancellationToken); return Results.Ok(new { matchId = match?.Id, match = matchReceipt, recorded = true, matchCreated = match is not null, charged = charge, credits = user.Credits, feedbackPrompt,
        activity, notificationSummary, sourceDecisionId = source?.Id, decisionId = decision.Id,
        hasRejected = change is null ? (bool?)null : await HasRejectedAsync(db, user, cancellationToken),
        myDecision = decision.Liked ? "liked" : "passed", decidedAt = decision.CreatedAt, myDecisionAt = decision.CreatedAt, action = change?.Action });

    }

    private static Task<bool> HasRejectedAsync(AppDb db, User user, CancellationToken ct) =>
        db.Decisions.AnyAsync(row => row.ActorUserId == user.Id && row.ActorKind == user.ActiveKind && !row.Liked
            && (user.ActiveKind == "property" ? row.PropertyId == user.ActiveEntityId : row.SearchRequestId == user.ActiveEntityId), ct);

    private static async Task<DecisionActivityReceipt> CurrentActivityAsync(AppDb db, User user, Property p, SearchRequest s,
        DateTime now, CancellationToken ct)
    {
        var counts = await IncomingLikes.Awaiting(db, user).GroupBy(_ => 1).Select(group => new {
            Total = group.Count(), Unseen = group.Count(row => row.Decision.RecipientSeenAt == null
                && row.Decision.CreatedAt > now.AddDays(-LikeRefundPolicy.ResponseDays)) }).SingleOrDefaultAsync(ct);
        return new(user.ActiveKind!, user.ActiveKind == "property" ? p.Id : s.Id,
            counts?.Total ?? 0, null, counts?.Unseen ?? 0, null);
    }
private static async Task<NotificationSummaryReceipt> DecisionNotificationSummary(AppDb db, User user, CancellationToken cancellationToken)
{
    // The existing actor account lock covers the new match notification and
    // its menu-visit boundary. One aggregate reads only this user's scalars.
    var owned = db.UserNotifications.AsNoTracking().Where(item => item.UserId == user.Id).GroupBy(item => item.UserId);
    var visitedAt = NotificationVisits.Normalize(user.NotificationLastVisitAt);
    var counts = visitedAt is DateTime boundary
        ? await owned.Select(group => new { Unread = group.Count(item => item.ReadAt == null), New = group.Count(item => item.CreatedAt > boundary) }).SingleOrDefaultAsync(cancellationToken)
        : await owned.Select(group => new { Unread = group.Count(item => item.ReadAt == null), New = group.Count() }).SingleOrDefaultAsync(cancellationToken);
    return new(counts?.Unread ?? 0, counts?.New ?? 0, visitedAt);
}
private static async Task<object> DecisionMatchReceipt(AppDb db, Match match, Property property, SearchRequest search,
    User viewer, User[] participants, CancellationToken cancellationToken, MatchEvaluation? evaluation = null)
{
    // A replay can refer to an older conversation. Read only this match's
    // unread scalar and pair score, never the inbox or any message bodies.
    var fresh = evaluation is not null;
    evaluation ??= await MatchingPairEvaluation.EvaluateAsync(db, property, search,
        sellerPerspective: property.OwnerId == viewer.Id, includeReasons: false, cancellationToken: cancellationToken);
    var unread = fresh ? 0 : await ConversationMessages.UnreadInMatches(db.Messages.AsNoTracking(), [match.Id], viewer.Id)
        .CountAsync(cancellationToken);
    var seller = participants.Single(user => user.Id == property.OwnerId);
    var buyer = participants.Single(user => user.Id == search.OwnerId);
    var partner = property.OwnerId == viewer.Id ? buyer : seller;
    return Dto.Match(match, property, search, viewer.Id,
        new ListingConnectionContact(partner.Id, partner.Name, partner.Email, partner.Phone, partner.AccountType),
        new PublicOwnerSummary(seller.AccountType, seller.FirstName),
        new PublicOwnerSummary(buyer.AccountType, buyer.FirstName), evaluation, unread);
}

}
