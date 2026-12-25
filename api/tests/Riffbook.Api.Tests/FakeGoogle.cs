using System.Net;
using System.Net.Http.Json;
using System.Web;
using Microsoft.AspNetCore.Authentication.Google;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.TestHost;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace Riffbook.Api.Tests;

/// <summary>
/// Stands in for Google's servers. The app runs its real Google handler, with its state, cookies
/// and claims, but its calls for a token and the account details are answered here.
/// </summary>
public sealed class FakeGoogle : HttpMessageHandler
{
    /// <summary>What Google reports about the person signing in.</summary>
    public object Account { get; set; } = new { };

    public WebApplicationFactory<Program> CreateApp(string connectionString, params (string Key, string Value)[] settings) =>
        new WebApplicationFactory<Program>().WithWebHostBuilder(host =>
        {
            host.UseSetting("ConnectionStrings:Riffbook", connectionString);
            host.UseSetting("Authentication:Google:ClientId", "test-client");
            host.UseSetting("Authentication:Google:ClientSecret", "test-only");
            foreach (var (key, value) in settings)
            {
                host.UseSetting(key, value);
            }

            // UseSetting loses to environment variables, so a terminal set up to run the app would
            // change these two. The Google settings stay above because the app reads them earlier.
            host.ConfigureAppConfiguration(configuration => configuration.AddInMemoryCollection(
                new[] { "SignUpMode", "OwnerEmail" }.Select(name => KeyValuePair.Create<string, string?>(
                    name, settings.LastOrDefault(setting => setting.Key == name).Value ?? ""))));

            host.ConfigureTestServices(services => services.Configure<GoogleOptions>(
                GoogleDefaults.AuthenticationScheme, options => options.BackchannelHttpHandler = this));
        });

    /// <summary>Goes from the login endpoint through the callback, as a browser would.</summary>
    public static async Task<HttpResponseMessage> SignInAsync(HttpClient client)
    {
        using var login = await client.GetAsync("/api/auth/login", TestContext.Current.CancellationToken);
        Assert.Equal(HttpStatusCode.Redirect, login.StatusCode);
        Assert.Equal("accounts.google.com", login.Headers.Location!.Host);

        var state = HttpUtility.ParseQueryString(login.Headers.Location.Query)["state"];
        return await client.GetAsync(
            $"/api/auth/signin-google?code=test-code&state={Uri.EscapeDataString(state!)}",
            TestContext.Current.CancellationToken);
    }

    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
    {
        object body = request.RequestUri!.GetLeftPart(UriPartial.Path) switch
        {
            var url when url == GoogleDefaults.TokenEndpoint => new { access_token = "test-token", token_type = "Bearer" },
            var url when url == GoogleDefaults.UserInformationEndpoint => Account,
            var url => throw new InvalidOperationException($"Unexpected request to {url}"),
        };
        return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK) { Content = JsonContent.Create(body) });
    }
}
