using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;

namespace Riffbook.Api.Tests;

/// <summary>Runs the app as in production. Each test needs its own stored keys, so no database is shared.</summary>
public sealed class SessionKeyTests : IAsyncLifetime
{
    private readonly PostgresDatabase database = new();
    private readonly FakeGoogle google = new()
    {
        Account = new { sub = "player", email = "player@example.com", email_verified = true },
    };

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask InitializeAsync() => await database.CreateEmptyAsync();

    public ValueTask DisposeAsync() => database.DisposeAsync();

    [Fact]
    public async Task Stored_key_is_encrypted_and_a_restart_keeps_the_session()
    {
        var certificate = NewCertificate();
        var session = await SignInAsync(certificate);

        var stored = Assert.Single(await StoredKeysAsync());
        Assert.Contains("<encryptedSecret ", stored);
        Assert.DoesNotContain("<masterKey", stored);
        Assert.DoesNotContain("<value", stored);
        Assert.Equal(HttpStatusCode.OK, await MeAsync(session, certificate));
        Assert.Equal([stored], await StoredKeysAsync());
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Session_made_with_a_plain_key_is_refused_and_the_key_replaced(bool updateOnStart)
    {
        var old = await SignInAsync(certificate: null);
        var plain = Assert.Single(await StoredKeysAsync());
        Assert.Contains("<masterKey", plain);
        Assert.Equal(HttpStatusCode.OK, await MeAsync(old, certificate: null));

        var certificate = NewCertificate();
        Assert.Equal(HttpStatusCode.Unauthorized, await MeAsync(old, certificate, updateOnStart: updateOnStart));

        // The start-up update deletes the plain key. Without the update it stays, but is not used.
        var stored = await StoredKeysAsync();
        Assert.Equal(!updateOnStart, stored.Contains(plain));
        Assert.Contains("<encryptedSecret ", Assert.Single(stored, key => key != plain));
        Assert.Equal(HttpStatusCode.OK, await MeAsync(await SignInAsync(certificate), certificate));
    }

    [Fact]
    public async Task Copies_starting_at_once_replace_a_plain_key_and_accept_each_others_sessions()
    {
        await SignInAsync(certificate: null);
        var certificate = NewCertificate();

        await using var first = CreateApp(certificate);
        await using var second = CreateApp(certificate);
        await Task.WhenAll(new[] { first, second }.Select(app => Task.Run(() => app.Services, Cancel)));

        Assert.All(await StoredKeysAsync(), key => Assert.Contains("<encryptedSecret ", key));
        Assert.Equal(HttpStatusCode.OK, await MeAsync(await SignInAsync(first), second));
        Assert.Equal(HttpStatusCode.OK, await MeAsync(await SignInAsync(second), first));
    }

    [Fact]
    public async Task Replacing_the_certificate_keeps_sessions_while_the_old_one_is_listed()
    {
        // An old certificate only reads, so it may have expired.
        var expires = DateTimeOffset.Now.AddSeconds(15);
        var expiring = NewCertificate(expires);
        var session = await SignInAsync(expiring);
        var certificate = NewCertificate();
        await Task.Delay(expires - DateTimeOffset.Now, Cancel);

        Assert.Equal(HttpStatusCode.OK, await MeAsync(session, certificate, $"{NewCertificate()} {expiring}"));
    }

    [Fact]
    public async Task Wrong_certificate_stops_the_start_and_leaves_the_keys()
    {
        var right = NewCertificate();
        var session = await SignInAsync(right);
        var stored = await StoredKeysAsync();

        await AssertDoesNotStartAsync("is in neither SessionKeyCertificate nor SessionKeyOldCertificates", NewCertificate());

        Assert.Equal(stored, await StoredKeysAsync());
        Assert.Equal(HttpStatusCode.OK, await MeAsync(session, right));
    }

    [Fact]
    public async Task Missing_unreadable_or_expired_certificate_stops_the_start()
    {
        const string Unreadable = "SessionKeyCertificate does not hold a readable RSA certificate";
        using var rsa = RSA.Create(2048);
        using var ecdsa = ECDsa.Create();
        var withoutKey = Convert.ToBase64String(Encoding.UTF8.GetBytes(
            SelfSigned(new("CN=Test", rsa, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)).ExportCertificatePem()));
        var notRsa = Encode(SelfSigned(new("CN=Test", ecdsa, HashAlgorithmName.SHA256)), ecdsa);

        await AssertDoesNotStartAsync("SessionKeyCertificate is not set", certificate: "");
        await AssertDoesNotStartAsync(Unreadable, "not base64");
        await AssertDoesNotStartAsync(Unreadable, Convert.ToBase64String("not a certificate"u8));
        await AssertDoesNotStartAsync(Unreadable, withoutKey);
        await AssertDoesNotStartAsync(Unreadable, notRsa);
        await AssertDoesNotStartAsync("expired on", NewCertificate(expires: DateTimeOffset.Now.AddSeconds(-1)));
        await AssertDoesNotStartAsync(
            "SessionKeyOldCertificates does not hold a readable RSA certificate", NewCertificate(), "bm90aGluZw==");

        // Refused before the database is touched, so nothing was stored without encryption.
        await using var db = database.CreateContext();
        Assert.Empty(await db.Database.GetAppliedMigrationsAsync(Cancel));
    }

    /// <summary>Without a certificate the app runs in development, the only place where that is allowed.</summary>
    private WebApplicationFactory<Program> CreateApp(
        string? certificate, string oldCertificates = "", bool updateOnStart = true) =>
        google.CreateApp(
            database.ConnectionString,
            ("SignUpMode", "Open"),
            ("MigrateOnStart", updateOnStart.ToString()),
            ("SessionKeyCertificate", certificate ?? ""),
            ("SessionKeyOldCertificates", oldCertificates))
            .WithWebHostBuilder(host => host.UseEnvironment(certificate is null ? "Development" : "Production"));

    private async Task AssertDoesNotStartAsync(string message, string certificate, string oldCertificates = "")
    {
        await using var app = CreateApp(certificate, oldCertificates);
        var error = Assert.ThrowsAny<Exception>(() => app.Services);
        Assert.Contains(message, error.ToString());
    }

    private async Task<string> SignInAsync(string? certificate)
    {
        await using var app = CreateApp(certificate);
        return await SignInAsync(app);
    }

    private static async Task<string> SignInAsync(WebApplicationFactory<Program> app)
    {
        using var client = CreateClient(app);
        using var callback = await FakeGoogle.SignInAsync(client);
        return callback.Headers.GetValues("Set-Cookie")
            .Single(cookie => cookie.StartsWith("Riffbook=", StringComparison.Ordinal)).Split(';')[0];
    }

    private async Task<HttpStatusCode> MeAsync(
        string session, string? certificate, string oldCertificates = "", bool updateOnStart = true)
    {
        await using var app = CreateApp(certificate, oldCertificates, updateOnStart);
        return await MeAsync(session, app);
    }

    private static async Task<HttpStatusCode> MeAsync(string session, WebApplicationFactory<Program> app)
    {
        using var client = CreateClient(app);
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/me") { Headers = { { "Cookie", session } } };
        using var response = await client.SendAsync(request, Cancel);
        return response.StatusCode;
    }

    private static HttpClient CreateClient(WebApplicationFactory<Program> app) =>
        app.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri("https://localhost") });

    private async Task<List<string>> StoredKeysAsync()
    {
        await using var db = database.CreateContext();
        return await db.DataProtectionKeys.OrderBy(key => key.Id).Select(key => key.Xml!).ToListAsync(Cancel);
    }

    private static string NewCertificate(DateTimeOffset? expires = null)
    {
        using var key = RSA.Create(2048);
        return Encode(SelfSigned(new("CN=Test", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1), expires), key);
    }

    private static X509Certificate2 SelfSigned(CertificateRequest request, DateTimeOffset? expires = null) =>
        request.CreateSelfSigned(DateTimeOffset.Now.AddDays(-1), expires ?? DateTimeOffset.Now.AddDays(1));

    /// <summary>The form README.md's command makes: both PEM blocks, in base64.</summary>
    private static string Encode(X509Certificate2 certificate, AsymmetricAlgorithm key)
    {
        using (certificate)
        {
            return Convert.ToBase64String(Encoding.UTF8.GetBytes(
                $"{key.ExportPkcs8PrivateKeyPem()}\n{certificate.ExportCertificatePem()}\n"));
        }
    }
}
