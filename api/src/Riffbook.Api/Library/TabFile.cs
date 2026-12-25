using System.IO.Compression;
using System.Text;
using System.Text.Json;
using System.Xml;
using System.Xml.Linq;
using AlphaTab.Core.EcmaScript;
using AlphaTab.Exporter;
using AlphaTab.Importer;
using AlphaTab.Model;
using Riffbook.Api.Data;

namespace Riffbook.Api.Library;

/// <summary>Checks one file with alphaTab and sums it up. Runs in the process TabReader starts.</summary>
public static class TabFile
{
    public const int MaxBytes = 10 * 1024 * 1024;

    // An unpacked score is a few megabytes at most. This stops zip bombs early.
    private const long MaxUnpackedBytes = 64 * 1024 * 1024;

    private const string Unreadable = "The file is damaged or is not a tab Riffbook can read.";
    private static readonly byte[] GuitarProHeader = "FICHIER GUITAR PRO v"u8.ToArray();

    public static int ReadFromStandardInput(string fileName)
    {
        // Only the result may reach standard output.
        AlphaTab.Logger.LogLevel = AlphaTab.LogLevel.None;
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);
        using var input = new MemoryStream();
        using (var stdin = Console.OpenStandardInput())
        {
            stdin.CopyTo(input);
        }

        TabReading reading;
        try
        {
            reading = Read(fileName, input.ToArray());
        }
        catch (OutOfMemoryException)
        {
            return 1;
        }
        catch (Exception)
        {
            // alphaTab reports a broken file with many exception types.
            reading = new() { Error = Unreadable };
        }

        using var stdout = Console.OpenStandardOutput();
        JsonSerializer.Serialize(stdout, reading);
        return 0;
    }

    private static TabReading Read(string fileName, byte[] bytes)
    {
        if (bytes.Length == 0)
        {
            return new() { Error = "The file is empty." };
        }

        if (FormatFromName(fileName) is not { } format)
        {
            return new()
            {
                Error = "Riffbook reads .gp3, .gp4, .gp5, .gpx, .gp, .musicxml, .xml, .mxl and .alphatex files.",
            };
        }

        var zipEntries = bytes.AsSpan().StartsWith("PK"u8) ? ReadZipEntries(bytes) : [];
        if (FormatFromContent(bytes, zipEntries) != format)
        {
            return new() { Error = "The file's content does not match its file name ending." };
        }

        if (zipEntries.Sum(entry => entry.UnpackedBytes) > MaxUnpackedBytes)
        {
            return new() { Error = "The file unpacks to more data than a tab needs." };
        }

        if (format == TabFormat.MusicXml && zipEntries.Count > 0 && HoldsAudio(bytes, zipEntries))
        {
            return new() { Error = "The file has audio in it, which Riffbook does not store. Export it without audio and try again." };
        }

        var settings = new AlphaTab.Settings();
        settings.Importer.MaxDecodingBufferSize = MaxUnpackedBytes;
        var score = format == TabFormat.AlphaTex
            ? ScoreLoader.LoadAlphaTex(AlphaTexText(bytes), settings)
            : ScoreLoader.LoadScoreFromBytes(new Uint8Array(bytes), settings);
        if (score.Tracks.Count == 0 || score.MasterBars.Count == 0 || (format == TabFormat.AlphaTex && !HasBeats(score)))
        {
            return new() { Error = "The file has no music in it." };
        }

        byte[]? withoutAudio = null;
        if (score.BackingTrack is not null || zipEntries.Any(IsAudio))
        {
            score.BackingTrack = null;
            var export = new Gp7Exporter().Export(score, settings);
            withoutAudio = [.. export];
            if (withoutAudio.Length > MaxBytes)
            {
                return new() { Error = "The file is larger than 10 MB without its audio." };
            }
        }

        return new()
        {
            Format = format,
            Title = score.Title,
            Artist = score.Artist,
            Instruments = Summary(score.Tracks.Select(track => TabSummary.Instrument(track, format))),
            Tunings = Summary(score.Tracks.SelectMany(track => track.Staves).Select(staff => TabSummary.Tuning(staff, format))),
            WithoutAudio = withoutAudio,
        };
    }

    /// <summary>Any text without notes, even a comment, loads as alphaTex with one empty beat. A rest is not empty.</summary>
    private static bool HasBeats(Score score) =>
        score.Tracks.SelectMany(track => track.Staves).SelectMany(staff => staff.Bars)
            .SelectMany(bar => bar.Voices).SelectMany(voice => voice.Beats).Any(beat => !beat.IsEmpty);

    private static string AlphaTexText(byte[] bytes)
    {
        var text = new UTF8Encoding(false, throwOnInvalidBytes: true).GetString(bytes);
        return text.StartsWith('\uFEFF') ? text[1..] : text;
    }

    private static string Summary(IEnumerable<string?> parts) =>
        string.Join(", ", parts.Where(part => part is not null).Distinct().Take(8));

    private static TabFormat? FormatFromName(string fileName) =>
        Path.GetExtension(fileName).ToLowerInvariant() switch
        {
            ".gp3" => TabFormat.Gp3,
            ".gp4" => TabFormat.Gp4,
            ".gp5" => TabFormat.Gp5,
            ".gpx" => TabFormat.Gpx,
            ".gp" => TabFormat.Gp,
            ".musicxml" or ".xml" or ".mxl" => TabFormat.MusicXml,
            ".alphatex" => TabFormat.AlphaTex,
            _ => null,
        };

    private static TabFormat? FormatFromContent(byte[] bytes, List<Entry> zipEntries)
    {
        // Guitar Pro 3 to 5 starts with the length of the version text, then the text.
        var start = bytes.AsSpan(1);
        if (start.StartsWith(GuitarProHeader) && start.Length > GuitarProHeader.Length)
        {
            return start[GuitarProHeader.Length] switch
            {
                (byte)'3' => TabFormat.Gp3,
                (byte)'4' => TabFormat.Gp4,
                (byte)'5' => TabFormat.Gp5,
                _ => null,
            };
        }

        if (bytes.AsSpan().StartsWith("BCFZ"u8) || bytes.AsSpan().StartsWith("BCFS"u8))
        {
            return TabFormat.Gpx;
        }

        if (zipEntries.Count > 0)
        {
            return zipEntries.Any(entry => entry.Name == "Content/score.gpif") ? TabFormat.Gp
                : zipEntries.Any(entry => entry.Name == "META-INF/container.xml") ? TabFormat.MusicXml
                : null;
        }

        // The rest is text: XML, or alphaTex, which has no marker of its own.
        using var text = new StreamReader(new MemoryStream(bytes));
        int character;
        do
        {
            character = text.Read();
        }
        while (character >= 0 && char.IsWhiteSpace((char)character));
        return character == '<' ? TabFormat.MusicXml : TabFormat.AlphaTex;
    }

    /// <summary>Unpacks every entry to count its real size, since a zip file can lie about it.</summary>
    private static List<Entry> ReadZipEntries(byte[] bytes)
    {
        using var zip = new ZipArchive(new MemoryStream(bytes));
        var entries = new List<Entry>();
        var buffer = new byte[81920];
        long total = 0;
        foreach (var entry in zip.Entries)
        {
            using var stream = entry.Open();
            long size = 0;
            int read;
            while (total <= MaxUnpackedBytes && (read = stream.Read(buffer)) > 0)
            {
                size += read;
                total += read;
            }

            entries.Add(new(entry.FullName, size));
        }

        return entries;
    }

    // Guitar Pro 8 keeps audio tracks in this folder.
    private static bool IsAudio(Entry entry) =>
        entry.Name.StartsWith("Content/Assets/", StringComparison.Ordinal) && entry.UnpackedBytes > 0;

    /// <summary>Whether a compressed MusicXML file holds audio, by its files' names or by its own list of contents.</summary>
    private static bool HoldsAudio(byte[] bytes, List<Entry> zipEntries)
    {
        if (zipEntries.Any(entry => Path.GetExtension(entry.Name).ToLowerInvariant()
            is ".mp3" or ".wav" or ".ogg" or ".oga" or ".opus" or ".m4a" or ".aac" or ".flac" or ".aif" or ".aiff" or ".wma"
            or ".mp4" or ".m4b" or ".webm" or ".weba" or ".mka" or ".caf" or ".aifc" or ".amr"))
        {
            return true;
        }

        using var zip = new ZipArchive(new MemoryStream(bytes));
        using var stream = zip.GetEntry("META-INF/container.xml")!.Open();
        using var xml = XmlReader.Create(stream, new() { DtdProcessing = DtdProcessing.Ignore });
        return XDocument.Load(xml).Descendants().Any(element =>
            element.Name.LocalName == "rootfile"
            && element.Attribute("media-type")?.Value.Trim().StartsWith("audio/", StringComparison.OrdinalIgnoreCase) == true);
    }

    private sealed record Entry(string Name, long UnpackedBytes);
}
