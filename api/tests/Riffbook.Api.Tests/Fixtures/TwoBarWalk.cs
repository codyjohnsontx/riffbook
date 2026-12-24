using System.Buffers.Binary;
using System.IO.Compression;
using System.Text;
using AlphaTab.Core.EcmaScript;
using AlphaTab.Exporter;
using AlphaTab.Importer;
using AlphaTab.Model;

namespace Riffbook.Api.Tests.Fixtures;

/// <summary>
/// One tune, made up for these tests, in every format the library takes: two bars of quarter
/// notes for a guitar in dropped D and a bass. The .gp3, .gp4 and .gp5 files next to this one
/// come from make_guitar_pro.py; the others are written here.
/// </summary>
public static class TwoBarWalk
{
    public const string AlphaTex =
        """
        \title "Two Bar Walk" \artist "Riffbook Tests" \tempo 96
        \track "Lead" \staff {tabs} \tuning E4 B3 G3 D3 A2 D2 \instrument 27
        :4 5.3 7.2 5.2 7.4 | 5.3 7.2 5.2 7.4
        \track "Low end" \staff {tabs} \tuning G2 D2 A1 E1 \instrument 33
        :4 0.4 3.4 0.3 2.3 | 0.4 3.4 0.3 2.3
        """;

    private static readonly (string Name, int Program, int[] LowToHigh, (int String, int Fret)[] Notes)[] Tracks =
    [
        ("Lead", 27, [38, 45, 50, 55, 59, 64], [(3, 5), (2, 7), (2, 5), (4, 7)]),
        ("Low end", 33, [28, 33, 38, 43], [(4, 0), (4, 3), (3, 0), (3, 2)]),
    ];

    /// <summary>The file in the format its ending names.</summary>
    public static byte[] As(string extension) => extension switch
    {
        "gp3" or "gp4" or "gp5" => File.ReadAllBytes(
            Path.Combine(AppContext.BaseDirectory, "Fixtures", $"two-bar-walk.{extension}")),
        "gpx" => Gpx(),
        "gp" => Gp(audio: null),
        "musicxml" or "xml" => MusicXml(),
        "mxl" => Zip(
            ("META-INF/container.xml",
                """<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>"""u8.ToArray()),
            ("score.xml", MusicXml())),
        "alphatex" => Encoding.UTF8.GetBytes(AlphaTex),
        _ => throw new ArgumentException($"No fixture for {extension}"),
    };

    /// <summary>GP7, written by alphaTab's own exporter.</summary>
    public static byte[] Gp(byte[]? audio)
    {
        var score = ScoreLoader.LoadAlphaTex(AlphaTex, null);
        if (audio is not null)
        {
            score.BackingTrack = new BackingTrack { RawAudioFile = new Uint8Array(audio) };
        }

        return [.. new Gp7Exporter().Export(score, null)];
    }

    public static byte[] Zip(params (string Name, byte[] Bytes)[] files)
    {
        using var result = new MemoryStream();
        using (var zip = new ZipArchive(result, ZipArchiveMode.Create))
        {
            foreach (var (name, bytes) in files)
            {
                using var entry = zip.CreateEntry(name).Open();
                entry.Write(bytes);
            }
        }

        return result.ToArray();
    }

    /// <summary>Written by hand from the MusicXML 4.0 documentation, with string and fret for each note.</summary>
    private static byte[] MusicXml()
    {
        var xml = new StringBuilder(
            """
            <?xml version="1.0" encoding="UTF-8"?>
            <score-partwise version="4.0">
              <work><work-title>Two Bar Walk</work-title></work>
              <identification><creator type="composer">Riffbook Tests</creator></identification>
              <part-list>

            """);
        for (var t = 0; t < Tracks.Length; t++)
        {
            xml.AppendLine(
                $"""
                <score-part id="P{t}"><part-name>{Tracks[t].Name}</part-name>
                <score-instrument id="P{t}-I"><instrument-name>{Tracks[t].Name}</instrument-name></score-instrument>
                <midi-instrument id="P{t}-I"><midi-channel>{t + 1}</midi-channel><midi-program>{Tracks[t].Program + 1}</midi-program></midi-instrument></score-part>
                """);
        }

        xml.AppendLine("</part-list>");
        for (var t = 0; t < Tracks.Length; t++)
        {
            var (_, _, tuning, notes) = Tracks[t];
            xml.AppendLine($"""<part id="P{t}">""");
            for (var bar = 1; bar <= 2; bar++)
            {
                xml.AppendLine($"""<measure number="{bar}">""");
                if (bar == 1)
                {
                    xml.Append("<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time>")
                        .Append("<clef><sign>TAB</sign><line>5</line></clef>")
                        .Append($"<staff-details><staff-lines>{tuning.Length}</staff-lines>");
                    for (var line = 0; line < tuning.Length; line++)
                    {
                        var (step, alter, octave) = Pitch(tuning[line]);
                        xml.Append($"""<staff-tuning line="{line + 1}"><tuning-step>{step}</tuning-step>""")
                            .Append($"<tuning-alter>{alter}</tuning-alter><tuning-octave>{octave}</tuning-octave></staff-tuning>");
                    }

                    xml.AppendLine("</staff-details></attributes>");
                }

                foreach (var (@string, fret) in notes)
                {
                    var (step, alter, octave) = Pitch(tuning[^@string] + fret);
                    xml.Append($"<note><pitch><step>{step}</step><alter>{alter}</alter><octave>{octave}</octave></pitch>")
                        .Append("<duration>1</duration><voice>1</voice><type>quarter</type><notations><technical>")
                        .AppendLine($"<string>{@string}</string><fret>{fret}</fret></technical></notations></note>");
                }

                xml.AppendLine("</measure>");
            }

            xml.AppendLine("</part>");
        }

        return Encoding.UTF8.GetBytes(xml.Append("</score-partwise>").ToString());
    }

    private static (char Step, int Alter, int Octave) Pitch(int midi) =>
        ("CCDDEFFGGAAB"[midi % 12], midi % 12 is 1 or 3 or 6 or 8 or 10 ? 1 : 0, midi / 12 - 1);

    /// <summary>
    /// Guitar Pro 6: a hand-written score.gpif in a BCFZ container. No free tool writes this
    /// format, so the container follows the layout alphaTab's reader documents, and Guitar Pro 6
    /// itself has never opened the result.
    /// </summary>
    private static byte[] Gpx()
    {
        const int sector = 0x1000;
        var gpif = Encoding.UTF8.GetBytes(Gpif());
        var sectors = (gpif.Length + sector - 1) / sector;

        // Sector 0 is unused, sector 1 describes the file and the rest hold its bytes.
        var files = new byte[(2 + sectors) * sector];
        files.AsSpan(0, sector).Fill(0xFF);
        var entry = files.AsSpan(sector, sector);
        BinaryPrimitives.WriteInt32LittleEndian(entry, 2);
        "score.gpif"u8.CopyTo(entry[4..]);
        BinaryPrimitives.WriteInt32LittleEndian(entry[0x8C..], gpif.Length);
        for (var i = 0; i < sectors; i++)
        {
            BinaryPrimitives.WriteInt32LittleEndian(entry[(0x94 + 4 * i)..], 2 + i);
        }

        gpif.CopyTo(files, 2 * sector);
        return Bcfz([.. "BCFS"u8, .. files]);
    }

    /// <summary>Packs without looking for repeats: a 0 bit, a two-bit length, then up to three bytes.</summary>
    private static byte[] Bcfz(byte[] unpacked)
    {
        var bits = new List<bool>();
        foreach (var chunk in unpacked.Chunk(3))
        {
            bits.Add(false);
            bits.Add((chunk.Length & 1) != 0);
            bits.Add((chunk.Length & 2) != 0);
            foreach (var value in chunk)
            {
                for (var bit = 7; bit >= 0; bit--)
                {
                    bits.Add((value >> bit & 1) != 0);
                }
            }
        }

        var size = new byte[4];
        BinaryPrimitives.WriteInt32LittleEndian(size, unpacked.Length);
        var packed = bits.Chunk(8).Select(b => (byte)b.Select((on, i) => on ? 0x80 >> i : 0).Sum());
        return [.. "BCFZ"u8, .. size, .. packed];
    }

    private static string Gpif()
    {
        StringBuilder tracks = new(), bars = new(), voices = new(), beats = new(), notes = new();
        for (var t = 0; t < Tracks.Length; t++)
        {
            var (name, program, tuning, line) = Tracks[t];
            tracks.Append(
                $"""
                <Track id="{t}"><Name><![CDATA[{name}]]></Name><ShortName>{name}</ShortName>
                <GeneralMidi table="Instrument"><Program>{program}</Program><Port>0</Port><PrimaryChannel>{t * 2}</PrimaryChannel><SecondaryChannel>{t * 2 + 1}</SecondaryChannel></GeneralMidi>
                <Properties><Property name="Tuning"><Pitches>{string.Join(' ', tuning)}</Pitches></Property></Properties></Track>
                """);
            for (var bar = 0; bar < 2; bar++)
            {
                // Bars are numbered across the tracks first: bar 0 of each track, then bar 1.
                var id = bar * Tracks.Length + t;
                var first = id * line.Length;
                bars.Append($"""<Bar id="{id}"><Clef>G2</Clef><Voices>{id} -1 -1 -1</Voices></Bar>""");
                voices.Append($"""<Voice id="{id}"><Beats>{string.Join(' ', Enumerable.Range(first, line.Length))}</Beats></Voice>""");
                for (var n = 0; n < line.Length; n++)
                {
                    // GPIF counts strings from 0, starting at the lowest.
                    beats.Append($"""<Beat id="{first + n}"><Rhythm ref="0"/><Notes>{first + n}</Notes></Beat>""");
                    notes.Append(
                        $"""
                        <Note id="{first + n}"><Properties><Property name="String"><String>{tuning.Length - line[n].String}</String></Property>
                        <Property name="Fret"><Fret>{line[n].Fret}</Fret></Property></Properties></Note>
                        """);
                }
            }
        }

        return
            $"""
            <?xml version="1.0" encoding="utf-8"?>
            <GPIF><GPRevision>11621</GPRevision>
            <Score><Title><![CDATA[Two Bar Walk]]></Title><Artist><![CDATA[Riffbook Tests]]></Artist></Score>
            <MasterTrack><Tracks>0 1</Tracks></MasterTrack>
            <Tracks>{tracks}</Tracks>
            <MasterBars><MasterBar><Time>4/4</Time><Bars>0 1</Bars></MasterBar><MasterBar><Time>4/4</Time><Bars>2 3</Bars></MasterBar></MasterBars>
            <Bars>{bars}</Bars><Voices>{voices}</Voices><Beats>{beats}</Beats><Notes>{notes}</Notes>
            <Rhythms><Rhythm id="0"><NoteValue>Quarter</NoteValue></Rhythm></Rhythms></GPIF>
            """;
    }
}
