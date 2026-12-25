using System.Net;
using System.Web;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Riffbook.Api.Tests;

public class SignInTests(PostgresDatabase database) : IClassFixture<PostgresDatabase>
{
    private const string Refused = "/sign-in?error=not-allowed";
    private readonly FakeGoogle google = new();

    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Allowed_person_signs_in_and_out()
    {
        await AllowAsync("Player@Example.com");
        google.Account = Account("allowed", "pLAYER@example.com");
        await using var app = CreateApp();
        using var client = CreateClient(app);

        using var callback = await FakeGoogle.SignInAsync(client);

        AssertRedirect("/", callback);
        var cookie = Assert.Single(SetCookies(callback), c => c.StartsWith("Riffbook=", StringComparison.Ordinal));
        Assert.Contains("; expires=", cookie);
        using var me = await client.GetAsync("/api/me", Cancel);
        Assert.Equal(HttpStatusCode.OK, me.StatusCode);
        Assert.Equal("""{"email":"pLAYER@example.com"}""", await me.Content.ReadAsStringAsync(Cancel));

        using var logout = await PostAsync(client, "/api/auth/logout", withHeader: true);
        Assert.Equal(HttpStatusCode.NoContent, logout.StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(client, "/api/me"));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("AllowList")]
    [InlineData("opne")]
    public async Task Person_not_on_the_list_is_refused_unless_sign_up_is_open(string? mode)
    {
        google.Account = Account("stranger", "stranger@example.com");
        await using var app = CreateApp(mode is null ? [] : [("SignUpMode", mode)]);
        using var client = CreateClient(app);

        await AssertRefusedAsync(client, "stranger");
    }

    [Fact]
    public async Task Open_mode_lets_anyone_in_and_is_read_at_runtime()
    {
        google.Account = Account("newcomer", "newcomer@example.com");
        await using var app = CreateApp();
        using var client = CreateClient(app);
        await AssertRefusedAsync(client, "newcomer");

        app.Services.GetRequiredService<IConfiguration>()["SignUpMode"] = "Open";

        using var callback = await FakeGoogle.SignInAsync(client);
        AssertRedirect("/", callback);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "/api/me"));
    }

    [Theory]
    [InlineData("AllowList", false, false)]
    [InlineData("AllowList", null, false)]
    [InlineData("Open", false, true)]
    [InlineData("Open", null, true)]
    public async Task Unverified_email_is_admitted_only_when_sign_up_is_open(string mode, bool? verified, bool admitted)
    {
        var subject = $"unverified-{mode}-{verified}";
        await AllowAsync("unverified@example.com");
        google.Account = verified is null
            ? new { sub = subject, email = "unverified@example.com" }
            : Account(subject, "unverified@example.com", verified.Value);
        await using var app = CreateApp(("SignUpMode", mode));
        using var client = CreateClient(app);

        if (!admitted)
        {
            await AssertRefusedAsync(client, subject);
            return;
        }

        using var callback = await FakeGoogle.SignInAsync(client);
        AssertRedirect("/", callback);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "/api/me"));
    }

    [Fact]
    public async Task Owner_from_configuration_is_added_to_the_allow_list()
    {
        google.Account = Account("owner", "owner@example.com");
        await using var app = CreateApp(("OwnerEmail", " Owner@Example.com "));

        // Twice, to show that seeding again changes nothing.
        for (var attempt = 0; attempt < 2; attempt++)
        {
            using var client = CreateClient(app);
            using var callback = await FakeGoogle.SignInAsync(client);
            AssertRedirect("/", callback);
        }

        await using var db = database.CreateContext();
        Assert.Equal(1, await db.AllowedUsers.CountAsync(a => a.Email == "owner@example.com", Cancel));
    }

    [Fact]
    public async Task Owner_already_on_the_list_in_another_case_is_not_added_again()
    {
        await AllowAsync("Listed.Owner@Example.com");
        google.Account = Account("listed-owner", "listed.owner@example.com");
        await using var app = CreateApp(("OwnerEmail", "listed.owner@example.com"));
        using var client = CreateClient(app);

        using var callback = await FakeGoogle.SignInAsync(client);

        AssertRedirect("/", callback);
        await using var db = database.CreateContext();
        var stored = await db.AllowedUsers.Where(a => a.Email.ToLower() == "listed.owner@example.com")
            .Select(a => a.Email).ToListAsync(Cancel);
        Assert.Equal(["Listed.Owner@Example.com"], stored);
    }

    [Theory]
    [InlineData("SignUpMode", "Open")]
    [InlineData("OwnerEmail", "terminal@example.com")]
    public async Task Settings_in_the_terminal_do_not_reach_the_tests(string name, string value)
    {
        var before = Environment.GetEnvironmentVariable(name);
        Environment.SetEnvironmentVariable(name, value);
        try
        {
            google.Account = Account("terminal", "terminal@example.com");
            await using var app = CreateApp();
            using var client = CreateClient(app);

            await AssertRefusedAsync(client, "terminal");
        }
        finally
        {
            Environment.SetEnvironmentVariable(name, before);
        }
    }

    [Fact]
    public async Task Signing_in_again_keeps_one_user_and_updates_the_email()
    {
        await using var app = CreateApp(("SignUpMode", "Open"));
        foreach (var email in new[] { "before@example.com", "after@example.com" })
        {
            google.Account = Account("returning", email);
            using var client = CreateClient(app);
            using var callback = await FakeGoogle.SignInAsync(client);
            AssertRedirect("/", callback);
        }

        await using var db = database.CreateContext();
        var user = await db.Users.SingleAsync(u => u.GoogleSubject == "returning", Cancel);
        Assert.Equal("after@example.com", user.Email);
        Assert.Equal(DateTime.UtcNow, user.CreatedAtUtc, TimeSpan.FromMinutes(5));
    }

    [Fact]
    public async Task Every_cookie_is_http_only_secure_and_lax()
    {
        google.Account = Account("cookies", "cookies@example.com");
        await using var app = CreateApp(("SignUpMode", "Open"));
        using var client = CreateClient(app);

        using var login = await client.GetAsync("/api/auth/login", Cancel);
        using var callback = await FakeGoogle.SignInAsync(client);

        Assert.NotEmpty(SetCookies(login));
        Assert.NotEmpty(SetCookies(callback));
        Assert.All(SetCookies(login).Concat(SetCookies(callback)), cookie =>
        {
            Assert.Contains("; httponly", cookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("; secure", cookie, StringComparison.OrdinalIgnoreCase);
            Assert.Contains("; samesite=lax", cookie, StringComparison.OrdinalIgnoreCase);
        });
    }

    [Fact]
    public async Task Callback_url_uses_the_forwarded_public_address()
    {
        await using var app = CreateApp();
        using var client = CreateClient(app);
        using var request = new HttpRequestMessage(HttpMethod.Get, "http://internal/api/auth/login");
        request.Headers.Add("X-Forwarded-Host", "riffbook.example");
        request.Headers.Add("X-Forwarded-Proto", "https");

        using var login = await client.SendAsync(request, Cancel);

        Assert.Equal(
            "https://riffbook.example/api/auth/signin-google",
            HttpUtility.ParseQueryString(login.Headers.Location!.Query)["redirect_uri"]);
    }

    [Fact]
    public async Task Cancelling_on_Google_or_a_forged_callback_returns_to_the_sign_in_page()
    {
        await using var app = CreateApp(("SignUpMode", "Open"));
        using var client = CreateClient(app);
        using var login = await client.GetAsync("/api/auth/login", Cancel);
        var state = Uri.EscapeDataString(HttpUtility.ParseQueryString(login.Headers.Location!.Query)["state"]!);

        using var cancelled = await client.GetAsync($"/api/auth/signin-google?error=access_denied&state={state}", Cancel);
        using var forged = await client.GetAsync("/api/auth/signin-google?code=test-code&state=forged", Cancel);

        AssertRedirect("/sign-in?error=failed", cancelled);
        AssertRedirect("/sign-in?error=failed", forged);
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(client, "/api/me"));
    }

    [Fact]
    public async Task State_changing_requests_need_the_header_and_a_session()
    {
        google.Account = Account("header", "header@example.com");
        await using var app = CreateApp(("SignUpMode", "Open"));
        using var client = CreateClient(app);

        using (var signedOut = await PostAsync(client, "/api/auth/logout", withHeader: true))
        {
            Assert.Equal(HttpStatusCode.Unauthorized, signedOut.StatusCode);
            Assert.Null(signedOut.Headers.Location);
        }

        using var callback = await FakeGoogle.SignInAsync(client);
        using var withoutHeader = await PostAsync(client, "/api/auth/logout", withHeader: false);

        Assert.Equal(HttpStatusCode.BadRequest, withoutHeader.StatusCode);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "/api/me"));
    }

    [Theory]
    [InlineData("Authentication:Google:ClientId")]
    [InlineData("Authentication:Google:ClientSecret")]
    public async Task Without_Google_settings_the_app_runs_but_nobody_can_sign_in(string missing)
    {
        await using var app = CreateApp(("SignUpMode", "Open"), (missing, ""));
        using var client = CreateClient(app);

        Assert.Equal(HttpStatusCode.OK, await StatusAsync(client, "/health"));
        Assert.Equal(HttpStatusCode.ServiceUnavailable, await StatusAsync(client, "/api/auth/login"));
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(client, "/api/auth/signin-google?code=test-code&state=x"));
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(client, "/api/me"));
    }

    private WebApplicationFactory<Program> CreateApp(params (string Key, string Value)[] settings) =>
        google.CreateApp(database.ConnectionString, settings);

    // HTTPS, because the client's cookie jar keeps Secure cookies to itself otherwise.
    private static HttpClient CreateClient(WebApplicationFactory<Program> app) =>
        app.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri("https://localhost") });

    private static object Account(string subject, string email, bool verified = true) =>
        new { sub = subject, email, email_verified = verified };

    private async Task AllowAsync(string email)
    {
        await using var db = database.CreateContext();
        await db.Database.ExecuteSqlAsync(
            $"INSERT INTO \"AllowedUser\" (\"Email\") VALUES ({email}) ON CONFLICT DO NOTHING", Cancel);
    }

    private async Task AssertRefusedAsync(HttpClient client, string subject)
    {
        using var callback = await FakeGoogle.SignInAsync(client);

        AssertRedirect(Refused, callback);
        Assert.DoesNotContain(SetCookies(callback), c => c.StartsWith("Riffbook=", StringComparison.Ordinal));
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(client, "/api/me"));
        await using var db = database.CreateContext();
        Assert.False(await db.Users.AnyAsync(u => u.GoogleSubject == subject, Cancel));
    }

    private static void AssertRedirect(string expected, HttpResponseMessage response)
    {
        Assert.Equal(HttpStatusCode.Redirect, response.StatusCode);
        Assert.Equal(expected, response.Headers.Location?.OriginalString);
    }

    private static IEnumerable<string> SetCookies(HttpResponseMessage response) =>
        response.Headers.TryGetValues("Set-Cookie", out var cookies) ? cookies : [];

    private static async Task<HttpStatusCode> StatusAsync(HttpClient client, string url)
    {
        using var response = await client.GetAsync(url, Cancel);
        return response.StatusCode;
    }

    private static async Task<HttpResponseMessage> PostAsync(HttpClient client, string url, bool withHeader)
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, url);
        if (withHeader)
        {
            request.Headers.Add("X-Riffbook", "1");
        }

        return await client.SendAsync(request, Cancel);
    }
}
