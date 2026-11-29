using Xunit;

namespace Otthonra.Tests;

// Full fixture plans validate descriptions with the production, fail-closed
// 100 ms regex budget. Run these builders without overlapping the nationwide
// catalogue/parity tests: their CPU and GC pressure must not turn a short,
// valid fixture description into a wall-clock validation timeout. Keep the
// production policy and all assertions unchanged; other collections stay parallel.
[CollectionDefinition(HostedFixturePlanCollection.Name, DisableParallelization = true)]
public sealed class HostedFixturePlanCollection
{
    public const string Name = "Hosted fixture plan construction";
}
