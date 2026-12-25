using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

namespace Riffbook.Api.Tests;

/// <summary>Runs apart from the other tests, because one test here changes the environment they all share.</summary>
[CollectionDefinition(nameof(HealthTests), DisableParallelization = true)]
[Collection(nameof(HealthTests))]
public class HealthTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Health_returns_ok()
    {
        await using var app = new AppWithoutDatabase();
        using var client = app.CreateClient();

        using var response = await client.GetAsync("/health", Cancel);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<HealthResponse>(Cancel);
        Assert.Equal("ok", body?.Status);
    }

    [Fact]
    public async Task A_database_set_in_the_terminal_is_left_alone()
    {
        await using var database = new PostgresDatabase();
        await database.CreateEmptyAsync();
        await using var db = database.CreateContext();
        var before = (Environment.GetEnvironmentVariable("MigrateOnStart"),
            Environment.GetEnvironmentVariable("ConnectionStrings__Riffbook"));
        Environment.SetEnvironmentVariable("MigrateOnStart", "true");
        Environment.SetEnvironmentVariable("ConnectionStrings__Riffbook", database.ConnectionString);
        try
        {
            await Health_returns_ok();
            Assert.Empty(await db.Database.GetAppliedMigrationsAsync(Cancel));

            // Once the tables exist, the app would also store a data protection key as it starts.
            await db.Database.MigrateAsync(Cancel);
            await Health_returns_ok();
            Assert.Empty(await db.DataProtectionKeys.ToListAsync(Cancel));
        }
        finally
        {
            Environment.SetEnvironmentVariable("MigrateOnStart", before.Item1);
            Environment.SetEnvironmentVariable("ConnectionStrings__Riffbook", before.Item2);
        }
    }

    /// <summary>Overrides the terminal's own settings, which may point at a database in use.</summary>
    private sealed class AppWithoutDatabase : WebApplicationFactory<Program>
    {
        protected override void ConfigureWebHost(IWebHostBuilder builder)
        {
            builder.UseSetting("MigrateOnStart", "false");
            builder.UseSetting("ConnectionStrings:Riffbook", "");
        }
    }

    private sealed record HealthResponse(string Status);
}
