using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

// The helper joins a kill-on-close job before starting the server. All of its
// children inherit the job, including Chrome, FFmpeg, and provider processes.
static class PortableHost
{
    [StructLayout(LayoutKind.Sequential)]
    struct BasicLimits
    {
        public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ExtendedLimits
    {
        public BasicLimits Basic;
        public ulong ReadOperationCount, WriteOperationCount, OtherOperationCount;
        public ulong ReadTransferCount, WriteTransferCount, OtherTransferCount;
        public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr attributes, string name);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr job, int kind, ref ExtendedLimits limits, uint size);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

    static int Main()
    {
        try
        {
            var job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero) throw new Win32Exception();
            var limits = new ExtendedLimits();
            limits.Basic.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if (!SetInformationJobObject(job, 9, ref limits, (uint)Marshal.SizeOf(limits)) ||
                !AssignProcessToJobObject(job, Process.GetCurrentProcess().Handle)) throw new Win32Exception();

            // The launcher owns the only write end of the input pipe.
            var watcher = new Thread(() => { Console.In.ReadToEnd(); Environment.Exit(125); });
            watcher.IsBackground = true;
            watcher.Start();
            var root = Environment.GetEnvironmentVariable("YS_ROOT");
            var node = System.IO.Path.Combine(root, "runtime", "node", "node.exe");
            var studio = System.IO.Path.Combine(root, "app", "apps", "studio");
            var backend = System.IO.Path.Combine(studio, "portable-backend.mjs");
            var config = new ProcessStartInfo(node, "\"" + backend + "\"")
            {
                WorkingDirectory = studio, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardOutput = true, RedirectStandardError = true,
            };
            using (var process = new Process())
            {
                process.StartInfo = config;
                process.OutputDataReceived += (_, line) => { if (line.Data != null) Console.Out.WriteLine(line.Data); };
                process.ErrorDataReceived += (_, line) => { if (line.Data != null) Console.Error.WriteLine(line.Data); };
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                while (!process.WaitForExit(250)) { }
                return process.ExitCode;
            }
        }
        catch (Exception error)
        {
            Console.Error.WriteLine("PortableHost: " + error.Message);
            return 126;
        }
    }
}
