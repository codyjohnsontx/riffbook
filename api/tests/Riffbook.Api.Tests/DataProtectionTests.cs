using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace Riffbook.Api.Tests;

public class DataProtectionTests(PostgresDatabase database) : IClassFixture<PostgresDatabase>
{
    [Fact]
    public async Task Protected_data_survives_an_app_restart()
    {
        string secret;
        await using (var first = CreateApp())
        {
            secret = Protector(first).Protect("signed in");
        }

        await using var db = database.CreateContext();
        Assert.Equal(1, await db.DataProtectionKeys.CountAsync(TestContext.Current.CancellationToken));

        await using var second = CreateApp();
        Assert.Equal("signed in", Protector(second).Unprotect(secret));
    }

    private WebApplicationFactory<Program> CreateApp() =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
            host.UseSetting("ConnectionStrings:Riffbook", database.ConnectionString));

    private static IDataProtector Protector(WebApplicationFactory<Program> app) =>
        app.Services.GetRequiredService<IDataProtectionProvider>().CreateProtector("test");
}
