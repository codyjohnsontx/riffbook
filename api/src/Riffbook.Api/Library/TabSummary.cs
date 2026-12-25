using AlphaTab.Model;
using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

/// <summary>The short instrument and tuning words shown in the library list.</summary>
public static class TabSummary
{
    // String 1 first, as alphaTab lists them. alphaTab's own ukulele presets are in other octaves.
    private static readonly double[][] UkuleleTunings =
        [[69, 64, 60, 67], [69, 64, 60, 55], [64, 59, 55, 50]];

    public static string Instrument(Track track, TabFormat format)
    {
        if (track.IsPercussion)
        {
            return "Drums";
        }

        var strings = track.Staves.FirstOrDefault(staff => staff.IsStringed)?.Tuning ?? [];
        if (track.Name.Contains("ukulele", StringComparison.OrdinalIgnoreCase)
            || UkuleleTunings.Any(tuning => tuning.SequenceEqual(strings)))
        {
            return "Ukulele";
        }

        // General MIDI program numbers, counted from 0.
        return track.PlaybackInfo.Program switch
        {
            // MusicXML often names no sound. The top string of a bass is at most C3.
            0 when format == TabFormat.MusicXml && strings.Count > 0 => strings.Max() <= 48 ? "Bass" : "Guitar",
            >= 24 and <= 31 => "Guitar",
            >= 32 and <= 39 => "Bass",
            105 => "Banjo",
            >= 0 and <= 7 => "Piano",
            _ => "Other",
        };
    }

    /// <summary>"Standard", a known name such as "Dropped D", or the notes from low to high. Fretted instruments only.</summary>
    public static string? Tuning(Staff staff, TabFormat format)
    {
        if (!staff.IsStringed || staff.IsPercussion || Instrument(staff.Track, format) is "Piano" or "Other")
        {
            return null;
        }

        var known = AlphaTab.Model.Tuning.FindTuning(staff.Tuning);
        if (known is { IsStandard: true } or { Name: "Bass 6 Strings Tuning" })
        {
            return "Standard";
        }

        // alphaTab calls this one "Open Dsus4", which few players would look for.
        return known is { Name: "Guitar Open Dsus4 Tuning" } ? "DADGAD"
            : known is null
            ? string.Join(' ', staff.Tuning.Reverse().Select(note => AlphaTab.Model.Tuning.GetTextForTuning(note, false)))
            : known.Name.Replace("Guitar ", "").Replace("Bass ", "").Replace(" Tuning", "");
    }
}
