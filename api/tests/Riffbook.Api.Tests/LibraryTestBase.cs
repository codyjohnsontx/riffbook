using System.Net;
using System.Net.Http.Json;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Riffbook.Api.Library;
using Riffbook.Api.Tests.Fixtures;

namespace Riffbook.Api.Tests;

/// <summary>Runs the app for signed-in people and speaks the library's API.</summary>
public abstract class LibraryTestBase(PostgresDatabase database) : IAsyncDisposable
{
    private readonly FakeGoogle google = new();
    private WebApplicationFactory<Program>? app;

    protected PostgresDatabase Database => database;
    protected static CancellationToken Cancel => TestContext.Current.CancellationToken;

    public async ValueTask DisposeAsync()
    {
        if (app is not null)
        {
            await app.DisposeAsync();
        }

        GC.SuppressFinalize(this);
    }

    /// <summary>Signs a new person in. Their requests carry the X-Riffbook header.</summary>
    protected async Task<HttpClient> SignInAsync(params (string Key, string Value)[] settings)
    {
        app ??= google.CreateApp(Database.ConnectionString, [("SignUpMode", "Open"), .. settings]);
        var client = CreateClient();
        await SignInAsync(client);
        client.DefaultRequestHeaders.Add("X-Riffbook", "1");
        return client;
    }

    /// <summary>Runs the app on its real server, which has limits the test server lacks, and signs a new person in.</summary>
    protected async Task<(Uri Address, string Cookie)> SignInOnKestrelAsync()
    {
        using var key = RSA.Create(2048);
        using var certificate = new CertificateRequest("CN=localhost", key, HashAlgorithmName.SHA256, RSASignaturePadding.Pkcs1)
            .CreateSelfSigned(DateTimeOffset.UtcNow.AddDays(-1), DateTimeOffset.UtcNow.AddDays(1));
        var served = X509CertificateLoader.LoadPkcs12(certificate.Export(X509ContentType.Pkcs12), null);
        app = google.CreateApp(Database.ConnectionString, ("SignUpMode", "Open"));
        app.UseKestrel(kestrel => kestrel.Listen(IPAddress.Loopback, 0, listen => listen.UseHttps(served)));
        app.StartServer();

        var address = app.ClientOptions.BaseAddress;
        using var handler = new HttpClientHandler
        {
            AllowAutoRedirect = false,
            ServerCertificateCustomValidationCallback = HttpClientHandler.DangerousAcceptAnyServerCertificateValidator,
        };
        using var client = new HttpClient(handler) { BaseAddress = address };
        await SignInAsync(client);
        return (address, handler.CookieContainer.GetCookieHeader(address));
    }

    private async Task SignInAsync(HttpClient client)
    {
        var person = Guid.NewGuid().ToString("N");
        google.Account = new { sub = person, email = $"{person}@example.com", email_verified = true };
        using var callback = await FakeGoogle.SignInAsync(client);
        Assert.Equal("/", callback.Headers.Location?.OriginalString);
    }

    protected HttpClient CreateClient() =>
        app!.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri("https://localhost") });

    protected static HttpRequestMessage Request(string method, string url)
    {
        var request = new HttpRequestMessage(new HttpMethod(method), url);
        request.Content = (method, url.EndsWith("/last-played", StringComparison.Ordinal)) switch
        {
            ("PATCH", _) => JsonContent.Create(new { title = "Taken over" }),
            ("PUT", _) or ("POST", false) => Form("walk.gp", TwoBarWalk.As("gp")),
            _ => null,
        };
        return request;
    }

    private static MultipartFormDataContent Form(string fileName, byte[] bytes) =>
        new() { { new ByteArrayContent(bytes), "file", fileName } };

    protected static async Task<HttpResponseMessage> UploadAsync(HttpClient client, string fileName, byte[] bytes)
    {
        using var form = Form(fileName, bytes);
        return await client.PostAsync("/api/tabs", form, Cancel);
    }

    protected static async Task<HttpResponseMessage> SaveContentAsync(
        HttpClient client, Guid id, string fileName, byte[] bytes)
    {
        using var form = Form(fileName, bytes);
        return await client.PutAsync($"/api/tabs/{id}/content", form, Cancel);
    }

    protected static async Task<TabReply> AddTabAsync(HttpClient client)
    {
        using var response = await UploadAsync(client, "walk.gp5", TwoBarWalk.As("gp5"));
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return (await ReadAsync<SavedReply>(response)).Tab;
    }

    protected static async Task<TabReply> GetTabAsync(HttpClient client, Guid id) =>
        (await client.GetFromJsonAsync<TabReply>($"/api/tabs/{id}", Cancel))!;

    protected static async Task<(string Format, byte[] Bytes)> GetContentAsync(HttpClient client, Guid id, string query)
    {
        using var response = await client.GetAsync($"/api/tabs/{id}/content{query}", Cancel);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (response.Headers.GetValues("X-Tab-Format").Single(), await response.Content.ReadAsByteArrayAsync(Cancel));
    }

    protected static async Task AssertContentAsync(
        HttpClient client, Guid id, string query, string format, byte[] bytes)
    {
        var content = await GetContentAsync(client, id, query);
        Assert.Equal(format, content.Format);
        Assert.Equal(bytes, content.Bytes);
    }

    protected static async Task<TabReply> RenameAsync(HttpClient client, Guid id, object change)
    {
        using var response = await client.PatchAsJsonAsync($"/api/tabs/{id}", change, Cancel);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return await ReadAsync<TabReply>(response);
    }

    protected static async Task<T> ReadAsync<T>(HttpResponseMessage response) =>
        (await response.Content.ReadFromJsonAsync<T>(Cancel))!;

    protected static async Task<string> DetailAsync(HttpResponseMessage response) =>
        (await ReadAsync<ProblemReply>(response)).Detail;

    private sealed record ProblemReply(string Detail);
}
