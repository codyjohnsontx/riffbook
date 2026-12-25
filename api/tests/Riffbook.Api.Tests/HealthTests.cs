using System.Net;
using System.Net.Http.Json;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;

namespace Riffbook.Api.Tests;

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
