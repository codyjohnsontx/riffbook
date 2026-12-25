using System.Net;
using Microsoft.EntityFrameworkCore;
using Riffbook.Api.Data;
using Riffbook.Api.Tests.Fixtures;

namespace Riffbook.Api.Tests;

/// <summary>
/// Checks running copies of the API image from outside. The image job in ci.yml starts
/// them and runs this test. A session made here is valid there, because they share the database that holds the
/// session keys and the certificate in SessionKeyCertificate that encrypts them.
/// </summary>
public class ImageTests
{
    private static CancellationToken Cancel => TestContext.Current.CancellationToken;

    [Fact(Explicit = true)]
    public async Task Running_copies_have_migrated_and_can_read_uploads()
    {
        var connectionString = Setting("RIFFBOOK_IMAGE_DATABASE");
        await using (var db = new RiffbookDbContext(
            new DbContextOptionsBuilder<RiffbookDbContext>().UseNpgsql(connectionString).Options))
        {
            Assert.Empty(await db.Database.GetPendingMigrationsAsync(Cancel));

            // The copies keep the allow list on.
            await db.Database.ExecuteSqlAsync(
                $"""INSERT INTO "AllowedUser" ("Email") VALUES ('image@example.com') ON CONFLICT DO NOTHING""", Cancel);
        }

        var google = new FakeGoogle
        {
            Account = new { sub = "image", email = "image@example.com", email_verified = true },
        };
        await using var app = google.CreateApp(connectionString, ("SignUpMode", "Open"));
        using var local = app.CreateClient(new() { AllowAutoRedirect = false, BaseAddress = new Uri("https://localhost") });
        using var callback = await FakeGoogle.SignInAsync(local);
        var session = callback.Headers.GetValues("Set-Cookie")
            .Single(cookie => cookie.StartsWith("Riffbook=", StringComparison.Ordinal)).Split(';')[0];

        foreach (var url in Setting("RIFFBOOK_IMAGE_URLS").Split(' '))
        {
            using var client = new HttpClient(new HttpClientHandler { UseCookies = false }) { BaseAddress = new Uri(url) };
            client.DefaultRequestHeaders.Add("Cookie", session);
            client.DefaultRequestHeaders.Add("X-Riffbook", "1");

            Assert.Equal(HttpStatusCode.Created, await UploadAsync(client, "walk.gp5", TwoBarWalk.As("gp5")));

            // Reaches the reader's memory limit, then a file of the largest size the API accepts.
            // The API has to outlive both within the memory it was given.
            Assert.Equal(HttpStatusCode.UnprocessableEntity, await UploadAsync(client, "beats.alphatex", "3.3.4*1000000000"u8.ToArray()));
            Assert.Equal(HttpStatusCode.UnprocessableEntity, await UploadAsync(client, "large.gp5", new byte[10 * 1024 * 1024]));
            Assert.Equal(HttpStatusCode.Created, await UploadAsync(client, "walk.gp", TwoBarWalk.As("gp")));
        }
    }

    private static async Task<HttpStatusCode> UploadAsync(HttpClient client, string fileName, byte[] bytes)
    {
        using var form = new MultipartFormDataContent { { new ByteArrayContent(bytes), "file", fileName } };
        using var response = await client.PostAsync("/api/tabs", form, Cancel);
        return response.StatusCode;
    }

    private static string Setting(string name) =>
        Environment.GetEnvironmentVariable(name) ?? throw new InvalidOperationException($"Set {name}; see the image job in ci.yml.");
}
