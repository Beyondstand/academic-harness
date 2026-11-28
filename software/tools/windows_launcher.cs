using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Academic Harness")]
[assembly: AssemblyProduct("Academic Harness")]
[assembly: AssemblyDescription("本地学术复现工作台")]
[assembly: AssemblyVersion("0.5.0.0")]

internal static class Launcher
{
    private const string PayloadResource = "AcademicHarness.Payload";
    private const string ReadyFile = ".ready";
    private const string ProductName = "Academic Harness";

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(int processId);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr GetStdHandle(int handle);

    [STAThread]
    private static int Main(string[] args)
    {
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling", false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths", false);
        bool terminal = Array.IndexOf(args, "--no-browser") >= 0 ||
                        Array.IndexOf(args, "--help") >= 0 ||
                        Array.IndexOf(args, "-h") >= 0;
        if (terminal)
        {
            IntPtr standardOutput = GetStdHandle(-11);
            if (standardOutput == IntPtr.Zero || standardOutput == new IntPtr(-1))
                AttachConsole(-1);
            var encoding = new UTF8Encoding(false);
            try { Console.OutputEncoding = encoding; }
            catch (IOException) { }
            Console.SetOut(new StreamWriter(Console.OpenStandardOutput(), encoding) { AutoFlush = true });
            Console.SetError(new StreamWriter(Console.OpenStandardError(), encoding) { AutoFlush = true });
        }

        string home = Environment.GetEnvironmentVariable("HARNESS_HOME");
        if (String.IsNullOrWhiteSpace(home))
            home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AcademicHarness");
        try
        {
            home = Path.GetFullPath(home);
            Directory.CreateDirectory(home);
            return args.Length == 0 ? RunSingleInstance(home, args) : RunApp(home, args, terminal, null);
        }
        catch (Exception error)
        {
            ShowError(home, error.ToString(), terminal);
            return 1;
        }
    }

    private static int RunSingleInstance(string home, string[] args)
    {
        string instance;
        using (SHA256 hash = SHA256.Create())
            instance = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(home.ToUpperInvariant()))).Replace("-", "");

        string version = Assembly.GetExecutingAssembly().GetName().Version.ToString();
        string endpoint = Path.Combine(home, "running-session-" + version + "-url.txt");
        using (var mutex = new Mutex(false, @"Local\AcademicHarness-Session-" + version + "-" + instance))
        {
            bool owns;
            try { owns = mutex.WaitOne(0); }
            catch (AbandonedMutexException) { owns = true; }
            if (!owns)
                return ReopenExistingInstance(endpoint);

            try
            {
                File.Delete(endpoint);
                return RunApp(home, args, false, endpoint);
            }
            finally
            {
                try { File.Delete(endpoint); }
                finally { mutex.ReleaseMutex(); }
            }
        }
    }

    private static int ReopenExistingInstance(string endpoint)
    {
        for (int attempt = 0; attempt < 48; attempt++)
        {
            string[] running;
            try { running = File.ReadAllLines(endpoint); }
            catch (IOException) { running = new string[0]; }
            int processId;
            Uri uri;
            if (running.Length == 2 && Int32.TryParse(running[0], out processId) &&
                IsRunning(processId) && TryLoopbackUrl(running[1], out uri))
            {
                Process.Start(new ProcessStartInfo(uri.AbsoluteUri) { UseShellExecute = true });
                return 0;
            }
            Thread.Sleep(250);
        }
        MessageBox.Show("应用已经启动。请在浏览器中打开已有的学术 Harness 页面。", ProductName,
            MessageBoxButtons.OK, MessageBoxIcon.Information);
        return 0;
    }

    private static bool IsRunning(int processId)
    {
        try
        {
            using (Process process = Process.GetProcessById(processId))
                return !process.HasExited;
        }
        catch (ArgumentException) { return false; }
        catch (InvalidOperationException) { return false; }
    }

    private static bool TryLoopbackUrl(string candidate, out Uri uri)
    {
        return Uri.TryCreate(candidate, UriKind.Absolute, out uri) &&
               uri.Scheme == Uri.UriSchemeHttp && uri.Host == "127.0.0.1" &&
               uri.Port > 0 && String.IsNullOrEmpty(uri.UserInfo);
    }

    private static string GetCacheDirectory(string home)
    {
        Assembly assembly = Assembly.GetExecutingAssembly();
        string digest;
        using (Stream resource = assembly.GetManifestResourceStream(PayloadResource))
        using (SHA256 hash = SHA256.Create())
            digest = BitConverter.ToString(hash.ComputeHash(resource)).Replace("-", "").ToLowerInvariant();

        string cache = Path.Combine(home, "runtime");
        Directory.CreateDirectory(cache);
        string target = Path.Combine(cache, digest.Substring(0, 24));
        if (IsReady(target, digest))
            return target;

        string staging = Path.Combine(cache, "stage-" + Guid.NewGuid().ToString("N").Substring(0, 20));
        Directory.CreateDirectory(staging);
        try
        {
            string stagingPrefix = Path.GetFullPath(staging) + Path.DirectorySeparatorChar;
            using (Stream resource = assembly.GetManifestResourceStream(PayloadResource))
            using (ZipArchive archive = new ZipArchive(resource, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string part = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                    string destination = Path.GetFullPath(Path.Combine(staging, part));
                    if (!destination.StartsWith(stagingPrefix, StringComparison.OrdinalIgnoreCase) ||
                        part.IndexOf(':') >= 0 || String.IsNullOrEmpty(entry.Name))
                        throw new InvalidDataException("Invalid path in application file: " + entry.FullName);

                    Directory.CreateDirectory(Path.GetDirectoryName(destination));
                    using (Stream source = entry.Open())
                    using (FileStream output = new FileStream(destination, FileMode.CreateNew, FileAccess.Write))
                        source.CopyTo(output);
                }
            }
            File.WriteAllText(Path.Combine(staging, ReadyFile), digest);
            try
            {
                Directory.Move(staging, target);
            }
            catch (IOException)
            {
                // Another launcher can finish extracting this exact payload first.
                if (!IsReady(target, digest))
                    throw;
            }
        }
        finally
        {
            string path = Path.GetFullPath(staging);
            if (String.Equals(Path.GetDirectoryName(path), Path.GetFullPath(cache), StringComparison.OrdinalIgnoreCase) &&
                Path.GetFileName(path).StartsWith("stage-", StringComparison.Ordinal) &&
                Directory.Exists(path))
                Directory.Delete(path, true);
        }
        return target;
    }

    private static bool IsReady(string folder, string digest)
    {
        string marker = Path.Combine(folder, ReadyFile);
        return File.Exists(marker) && File.ReadAllText(marker) == digest &&
               File.Exists(Path.Combine(folder, "python", "python.exe")) &&
               File.Exists(Path.Combine(folder, "app", "app.py"));
    }

    private static int RunApp(string home, string[] args, bool terminal, string endpoint)
    {
        string runtime = GetCacheDirectory(home);
        string appDir = Path.Combine(runtime, "app");
        var start = new ProcessStartInfo(Path.Combine(runtime, "python", "python.exe"));
        var arguments = new List<string> { "-B", "-u", "-X", "utf8", Path.Combine(appDir, "app.py") };
        arguments.AddRange(args);

        start.Arguments = String.Join(" ", arguments.ConvertAll(Quote).ToArray());
        start.WorkingDirectory = Directory.GetCurrentDirectory();
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.WindowStyle = ProcessWindowStyle.Hidden;
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;
        start.StandardOutputEncoding = Encoding.UTF8;
        start.StandardErrorEncoding = Encoding.UTF8;

        var recentError = new StringBuilder();
        using (Process child = new Process())
        {
            child.StartInfo = start;
            child.OutputDataReceived += (sender, eventArgs) =>
            {
                if (eventArgs.Data == null)
                    return;
                if (terminal)
                    Console.WriteLine(eventArgs.Data);
                if (endpoint != null)
                {
                    Match match = Regex.Match(eventArgs.Data, @"(?:^|HARNESS_URL=|\s)(http://127\.0\.0\.1:\d+(?:/[^\s]*)?)\s*$");
                    Uri uri;
                    if (match.Success && TryLoopbackUrl(match.Groups[1].Value, out uri))
                    {
                        try
                        {
                            File.WriteAllLines(endpoint, new[] { Process.GetCurrentProcess().Id.ToString(), uri.AbsoluteUri });
                        }
                        catch (IOException) { }
                        catch (UnauthorizedAccessException) { }
                    }
                }
            };
            child.ErrorDataReceived += (sender, eventArgs) =>
            {
                if (eventArgs.Data == null)
                    return;
                if (terminal)
                    Console.Error.WriteLine(eventArgs.Data);
                lock (recentError)
                {
                    recentError.AppendLine(eventArgs.Data);
                    if (recentError.Length > 8192)
                        recentError.Remove(0, recentError.Length - 8192);
                }
            };
            child.Start();
            child.BeginOutputReadLine();
            child.BeginErrorReadLine();
            child.WaitForExit();
            if (child.ExitCode != 0 && !terminal)
                ShowError(home, "Python exited with code " + child.ExitCode + Environment.NewLine + recentError.ToString(), false);
            return child.ExitCode;
        }
    }

    private static void ShowError(string home, string message, bool terminal)
    {
        if (terminal)
            Console.Error.WriteLine(message);
        else
            MessageBox.Show("应用未能启动。\n" + message, ProductName, MessageBoxButtons.OK, MessageBoxIcon.Error);
    }

    private static string Quote(string value)
    {
        var builder = new StringBuilder("\"");
        int slashes = 0;
        foreach (char symbol in value)
        {
            if (symbol == '\\')
            {
                slashes++;
                continue;
            }
            builder.Append('\\', symbol == '"' ? 2 * slashes + 1 : slashes);
            builder.Append(symbol);
            slashes = 0;
        }
        builder.Append('\\', 2 * slashes);
        return builder.Append('"').ToString();
    }
}
