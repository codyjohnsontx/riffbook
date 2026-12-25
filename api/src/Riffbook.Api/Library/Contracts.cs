using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

/// <summary>One tab as the API shows it. Described in README.md.</summary>
public sealed record TabReply(
    Guid Id,
    string Title,
    string? Artist,
    string Instruments,
    string Tunings,
    string SourceFormat,
    bool IsDraft,
    Guid? DerivedFromTabId,
    DateTime CreatedAtUtc,
    DateTime UpdatedAtUtc,
    DateTime? LastPlayedAtUtc)
{
    public static TabReply From(Tab tab) => new(
        tab.Id, tab.Title, tab.Artist, tab.Instruments, tab.Tunings, FormatName(tab.SourceFormat), tab.IsDraft,
        tab.DerivedFromTabId, tab.CreatedAtUtc, tab.UpdatedAtUtc, tab.LastPlayedAtUtc);

    /// <summary>The same lower-case names the database uses.</summary>
    public static string FormatName(TabFormat format) => format.ToString().ToLowerInvariant();
}

/// <summary>The answer to storing a file.</summary>
public sealed record SavedReply(TabReply Tab, bool AudioRemoved);

/// <summary>A missing or null field stays as it is. An empty artist removes the artist.</summary>
public sealed record RenameRequest(string? Title, string? Artist);

/// <summary>The tab's active share link. The front end puts the token in its own address.</summary>
public sealed record ShareReply(string Token);

/// <summary>All that a share link shows. The content is the file's bytes, base64 in JSON.</summary>
public sealed record SharedTabReply(string Title, string Format, byte[] Content);
