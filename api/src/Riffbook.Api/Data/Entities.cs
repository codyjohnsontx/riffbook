namespace Riffbook.Api.Data;

public class User
{
    public Guid Id { get; set; }
    public required string GoogleSubject { get; set; }
    public required string Email { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}

public class AllowedUser
{
    public Guid Id { get; set; }
    public required string Email { get; set; }
    public DateTime AddedAtUtc { get; set; }
}

public class Tab
{
    public Guid Id { get; set; }
    public Guid OwnerId { get; set; }
    public required string Title { get; set; }
    public string? Artist { get; set; }

    /// <summary>Short summary for the library list.</summary>
    public required string Instruments { get; set; }

    /// <summary>Short summary for the library list.</summary>
    public required string Tunings { get; set; }

    public TabFormat SourceFormat { get; set; }
    public bool IsDraft { get; set; }

    /// <summary>The original tab when this one is a converted copy.</summary>
    public Guid? DerivedFromTabId { get; set; }

    public DateTime CreatedAtUtc { get; set; }
    public DateTime UpdatedAtUtc { get; set; }
    public DateTime? LastPlayedAtUtc { get; set; }
}

public class TabContent
{
    public Guid Id { get; set; }
    public Guid TabId { get; set; }
    public TabContentKind Kind { get; set; }
    public TabFormat Format { get; set; }
    public required byte[] Bytes { get; set; }
    public required byte[] Sha256 { get; set; }
}

public class ShareLink
{
    public Guid Id { get; set; }
    public Guid TabId { get; set; }

    /// <summary>128 random bits in base64url.</summary>
    public required string Token { get; set; }

    public DateTime CreatedAtUtc { get; set; }
    public DateTime? RevokedAtUtc { get; set; }
}

public class SyncMap
{
    public Guid Id { get; set; }
    public Guid TabId { get; set; }
    public required string RecordingKey { get; set; }

    /// <summary>Bar and millisecond offset pairs, never audio.</summary>
    public required string PointsJson { get; set; }

    public DateTime UpdatedAtUtc { get; set; }
}

public enum TabContentKind
{
    Original,
    Current,
}

/// <summary>Stored in lower case, for example "gp5" or "musicxml".</summary>
public enum TabFormat
{
    Gp3,
    Gp4,
    Gp5,
    Gpx,
    Gp,
    MusicXml,
    AlphaTex,
}
