using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Shapes;

namespace OpenClickSearch
{
    public sealed class CatalogItem
    {
        public string id = "";
        public string category = ""; // "tool", "preset", "effect", "transition"
        public string kind = "";
        public string badge = "";
        public string name = "";
        public string sub = "";
        public string shortcut = "";
        public string modeId = "";
        public string fxName = "";
        public string filePath = "";
        public string dataRef = "";
        public long byteHint = 0;

        public string nameL = "";
        public string subL = "";
        public string initials = "";
    }

    static class Program
    {
        private const int WH_KEYBOARD_LL = 13;
        private const int WM_KEYDOWN = 0x0100;
        private const int WM_SYSKEYDOWN = 0x0104;

        private delegate IntPtr LowLevelKeyboardProc(int nCode, IntPtr wParam, IntPtr lParam);

        [StructLayout(LayoutKind.Sequential)]
        private struct KBDLLHOOKSTRUCT
        {
            public uint vkCode;
            public uint scanCode;
            public uint flags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct MSG
        {
            public IntPtr hwnd;
            public uint message;
            public IntPtr wParam;
            public IntPtr lParam;
            public uint time;
            public int ptX;
            public int ptY;
        }

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr SetWindowsHookEx(int idHook, LowLevelKeyboardProc lpfn, IntPtr hMod, uint dwThreadId);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool UnhookWindowsHookEx(IntPtr hhk);

        [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr CallNextHookEx(IntPtr hhk, int nCode, IntPtr wParam, IntPtr lParam);

        [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
        private static extern IntPtr GetModuleHandle(string lpModuleName);

        [DllImport("user32.dll")]
        private static extern int GetMessage(out MSG lpMsg, IntPtr hWnd, uint wMsgFilterMin, uint wMsgFilterMax);

        [DllImport("user32.dll")]
        private static extern bool TranslateMessage(ref MSG lpMsg);

        [DllImport("user32.dll")]
        private static extern IntPtr DispatchMessage(ref MSG lpMsg);

        [DllImport("user32.dll")]
        public static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        public static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern IntPtr SetActiveWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool BringWindowToTop(IntPtr hWnd);

        [DllImport("user32.dll")]
        public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        public static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll", EntryPoint = "GetWindowLong")]
        private static extern IntPtr GetWindowLong32(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtr")]
        private static extern IntPtr GetWindowLongPtr64(IntPtr hWnd, int nIndex);

        [DllImport("user32.dll", EntryPoint = "SetWindowLong")]
        private static extern IntPtr SetWindowLong32(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr")]
        private static extern IntPtr SetWindowLongPtr64(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

        private const int GWL_EXSTYLE = -20;
        private const int GWLP_HWNDPARENT = -8;
        private const long WS_EX_TOOLWINDOW = 0x00000080L;
        private const long WS_EX_APPWINDOW = 0x00040000L;

        private static IntPtr GetWindowLongPtrSafe(IntPtr hWnd, int nIndex)
        {
            return IntPtr.Size == 8 ? GetWindowLongPtr64(hWnd, nIndex) : GetWindowLong32(hWnd, nIndex);
        }

        private static void SetWindowLongPtrSafe(IntPtr hWnd, int nIndex, IntPtr val)
        {
            if (IntPtr.Size == 8) SetWindowLongPtr64(hWnd, nIndex, val);
            else SetWindowLong32(hWnd, nIndex, val);
        }

        public static void ApplyToolWindowStyle(IntPtr hwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            try
            {
                long ex = GetWindowLongPtrSafe(hwnd, GWL_EXSTYLE).ToInt64();
                long next = (ex | WS_EX_TOOLWINDOW) & ~WS_EX_APPWINDOW;
                if (next != ex) SetWindowLongPtrSafe(hwnd, GWL_EXSTYLE, new IntPtr(next));
            }
            catch { }
        }

        public static void SetOwnerHwnd(IntPtr hwnd, IntPtr ownerHwnd)
        {
            if (hwnd == IntPtr.Zero) return;
            try { SetWindowLongPtrSafe(hwnd, GWLP_HWNDPARENT, ownerHwnd); } catch { }
        }

        public static void ForceForegroundWindow(IntPtr targetHwnd)
        {
            if (targetHwnd == IntPtr.Zero) return;
            IntPtr fg = GetForegroundWindow();
            if (fg == targetHwnd) return;
            uint curTid = GetCurrentThreadId();
            uint unusedPid;
            uint fgTid = (fg != IntPtr.Zero) ? GetWindowThreadProcessId(fg, out unusedPid) : 0;
            uint targetTid = GetWindowThreadProcessId(targetHwnd, out unusedPid);
            bool attachedFg = (fgTid != 0 && fgTid != curTid) && AttachThreadInput(curTid, fgTid, true);
            bool attachedTarget = (targetTid != 0 && targetTid != curTid && targetTid != fgTid) && AttachThreadInput(curTid, targetTid, true);
            try
            {
                BringWindowToTop(targetHwnd);
                SetForegroundWindow(targetHwnd);
                SetActiveWindow(targetHwnd);
            }
            catch { }
            finally
            {
                if (attachedTarget) AttachThreadInput(curTid, targetTid, false);
                if (attachedFg) AttachThreadInput(curTid, fgTid, false);
            }
        }

        [DllImport("user32.dll")]
        public static extern short GetAsyncKeyState(int vKey);

        [DllImport("user32.dll")]
        public static extern IntPtr MonitorFromPoint(System.Drawing.Point pt, uint dwFlags);

        [DllImport("shcore.dll")]
        private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

        public static void GetDpiAtPoint(System.Drawing.Point pt, out double scaleX, out double scaleY)
        {
            scaleX = 1.0;
            scaleY = 1.0;
            try
            {
                IntPtr hMon = MonitorFromPoint(pt, 2); // MONITOR_DEFAULTTONEAREST
                if (hMon != IntPtr.Zero)
                {
                    uint dx, dy;
                    if (GetDpiForMonitor(hMon, 0, out dx, out dy) == 0 && dx > 0 && dy > 0)
                    {
                        scaleX = dx / 96.0;
                        scaleY = dy / 96.0;
                        return;
                    }
                }
            }
            catch { }
            try
            {
                using (System.Drawing.Graphics g = System.Drawing.Graphics.FromHwnd(IntPtr.Zero))
                {
                    scaleX = g.DpiX / 96.0;
                    scaleY = g.DpiY / 96.0;
                }
            }
            catch { }
        }

        private static LowLevelKeyboardProc _hookProc;
        private static IntPtr _hookId = IntPtr.Zero;
        public static volatile bool HotkeyEnabled = true;
        public static volatile bool WantCtrl = false;
        public static volatile bool WantAlt = false;
        public static volatile bool WantShift = false;
        public static volatile uint WantVk = 0;

        private static int _parentPid = 0;
        private static int _selfPid = 0;
        private static long _lastFireTicks = 0;

        private static string _catalogPath = "";
        private static SearchWindow _win;
        private static Application _app;
        public static volatile IntPtr PendingPrevFg = IntPtr.Zero;

        private static bool IsDown(int vk)
        {
            return (GetAsyncKeyState(vk) & 0x8000) != 0;
        }

        public static uint KeyToVk(Key k)
        {
            if (k == Key.System) return 0;
            return (uint)KeyInterop.VirtualKeyFromKey(k);
        }

        private static uint ParseKeyVk(string tok)
        {
            if (string.IsNullOrEmpty(tok)) return 0;
            string u = tok.Trim().ToUpperInvariant();
            if (u.Length == 1)
            {
                char ch = u[0];
                if (ch >= 'A' && ch <= 'Z') return (uint)ch;
                if (ch >= '0' && ch <= '9') return (uint)ch;
                if (ch == '`' || ch == '~') return 0xC0;
                if (ch == '-' || ch == '_') return 0xBD;
                if (ch == '=' || ch == '+') return 0xBB;
                if (ch == '[' || ch == '{') return 0xDB;
                if (ch == ']' || ch == '}') return 0xDD;
                if (ch == '\\' || ch == '|') return 0xDC;
                if (ch == ';' || ch == ':') return 0xBA;
                if (ch == '\'' || ch == '"') return 0xDE;
                if (ch == ',' || ch == '<') return 0xBC;
                if (ch == '.' || ch == '>') return 0xBE;
                if (ch == '/' || ch == '?') return 0xBF;
            }
            if (u == "SPACE" || u == " ") return 0x20;
            if (u == "TAB") return 0x09;
            if (u == "ENTER" || u == "RETURN") return 0x0D;
            if (u == "ESC" || u == "ESCAPE") return 0x1B;
            if (u == "BACKSPACE") return 0x08;
            if (u == "DELETE" || u == "DEL") return 0x2E;
            if (u == "INSERT" || u == "INS") return 0x2D;
            if (u == "HOME") return 0x24;
            if (u == "END") return 0x23;
            if (u == "PAGEUP") return 0x21;
            if (u == "PAGEDOWN") return 0x22;
            if (u == "ARROWUP" || u == "UP") return 0x26;
            if (u == "ARROWDOWN" || u == "DOWN") return 0x28;
            if (u == "ARROWLEFT" || u == "LEFT") return 0x25;
            if (u == "ARROWRIGHT" || u == "RIGHT") return 0x27;
            if (u.StartsWith("F") && u.Length >= 2)
            {
                int fn;
                if (int.TryParse(u.Substring(1), out fn) && fn >= 1 && fn <= 24)
                    return (uint)(0x70 + (fn - 1));
            }
            return 0;
        }

        public static void ParseCombo(string combo)
        {
            bool c = false, a = false, s = false;
            uint v = 0;
            if (!string.IsNullOrEmpty(combo))
            {
                foreach (string raw in combo.Split('+'))
                {
                    string t = (raw ?? "").Trim().ToUpperInvariant();
                    if (t.Length == 0) continue;
                    if (t == "CTRL" || t == "CONTROL" || t == "CMD" || t == "META") c = true;
                    else if (t == "ALT" || t == "OPTION") a = true;
                    else if (t == "SHIFT") s = true;
                    else
                    {
                        uint vk = ParseKeyVk(t);
                        if (vk != 0) v = vk;
                    }
                }
            }
            WantCtrl = c;
            WantAlt = a;
            WantShift = s;
            WantVk = v;
        }

        public static bool IsModifierMatch(bool ctrl, bool alt, bool shift, uint vk)
        {
            return HotkeyEnabled && WantVk != 0 && vk == WantVk && ctrl == WantCtrl && alt == WantAlt && shift == WantShift;
        }

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetWindowText(IntPtr hWnd, System.Text.StringBuilder text, int count);

        public static bool IsPremiereOrSelfForeground(out IntPtr fgHwnd)
        {
            fgHwnd = GetForegroundWindow();
            if (fgHwnd == IntPtr.Zero) return false;
            uint pid;
            GetWindowThreadProcessId(fgHwnd, out pid);
            if (pid == 0) return false;
            if ((int)pid == _selfPid) return true;
            try
            {
                Process p = Process.GetProcessById((int)pid);
                string n = (p.ProcessName ?? "").ToLowerInvariant();
                if (n.Contains("premiere")) return true;
                if (n.Contains("cephtmlengine"))
                {
                    var sb = new System.Text.StringBuilder(128);
                    GetWindowText(fgHwnd, sb, sb.Capacity);
                    string title = sb.ToString().ToLowerInvariant();
                    return title.Contains("openclick") || title.Contains("opensearch");
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        // Dedicated ultra-fast WH_KEYBOARD_LL callback: zero allocation, zero UI blocking
        private static IntPtr HookCallback(int nCode, IntPtr wParam, IntPtr lParam)
        {
            if (nCode >= 0 && (wParam == (IntPtr)WM_KEYDOWN || wParam == (IntPtr)WM_SYSKEYDOWN))
            {
                uint vk = (uint)Marshal.ReadInt32(lParam);
                // On Alt+Tab while openSearch is shown, dismiss without restoring focus to Premiere so OS switches in 1 press
                SearchWindow visWin = _win;
                if (vk == 0x09 && visWin != null && visWin.IsVisibleFlag && (IsDown(0x12) || IsDown(0xA4) || IsDown(0xA5)))
                {
                    visWin.Dispatcher.BeginInvoke(new Action(() => visWin.HideSpotlight(false)));
                    return CallNextHookEx(_hookId, nCode, wParam, lParam);
                }

                if (HotkeyEnabled && WantVk != 0 && vk == WantVk)
                {
                    bool ctrl = IsDown(0x11) || IsDown(0xA2) || IsDown(0xA3);
                    bool shift = IsDown(0x10) || IsDown(0xA0) || IsDown(0xA1);
                    bool alt = IsDown(0x12) || IsDown(0xA4) || IsDown(0xA5);
                    if (ctrl == WantCtrl && shift == WantShift && alt == WantAlt)
                    {
                        IntPtr fg;
                        if (IsPremiereOrSelfForeground(out fg))
                        {
                            long now = DateTime.UtcNow.Ticks;
                            if (now - _lastFireTicks > 1800000) // 180ms debounce
                            {
                                _lastFireTicks = now;
                                SearchWindow w = _win;
                                if (w != null)
                                {
                                    w.Dispatcher.BeginInvoke(new Action(() => w.ToggleFromHotkey(fg)));
                                }
                            }
                            return (IntPtr)1;
                        }
                    }
                }
            }
            return CallNextHookEx(_hookId, nCode, wParam, lParam);
        }

        private static void RunHookThread()
        {
            _hookProc = HookCallback;
            using (Process cur = Process.GetCurrentProcess())
            using (ProcessModule mod = cur.MainModule)
            {
                _hookId = SetWindowsHookEx(WH_KEYBOARD_LL, _hookProc, GetModuleHandle(mod.ModuleName), 0);
            }
            if (_hookId == IntPtr.Zero) return;
            MSG msg;
            while (GetMessage(out msg, IntPtr.Zero, 0, 0) > 0)
            {
                TranslateMessage(ref msg);
                DispatchMessage(ref msg);
            }
            UnhookWindowsHookEx(_hookId);
        }

        public static void Emit(string line)
        {
            try
            {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            }
            catch { }
        }

        [STAThread]
        static int Main(string[] args)
        {
            _selfPid = Process.GetCurrentProcess().Id;
            string combo = "Ctrl+Space";
            bool fxOn = true;
            bool animOn = true;
            bool cursorOn = true;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--combo" && i + 1 < args.Length) combo = args[++i];
                else if (args[i] == "--pid" && i + 1 < args.Length) int.TryParse(args[++i], out _parentPid);
                else if (args[i] == "--catalog" && i + 1 < args.Length) _catalogPath = args[++i];
                else if (args[i] == "--fx" && i + 1 < args.Length) fxOn = args[++i] != "0";
                else if (args[i] == "--anim" && i + 1 < args.Length) animOn = args[++i] != "0";
                else if (args[i] == "--cursor" && i + 1 < args.Length) cursorOn = args[++i] != "0";
            }

            ParseCombo(combo);

            _app = new Application { ShutdownMode = ShutdownMode.OnExplicitShutdown };
            _app.DispatcherUnhandledException += (s, ev) =>
            {
                ev.Handled = true;
                try { if (_win != null) _win.HideSpotlight(false); } catch { }
            };

            _win = new SearchWindow(_catalogPath, fxOn, animOn, cursorOn, combo);

            // Pre-warm WPF surface without activating or flashing
            _win.ShowActivated = false;
            _win.Opacity = 0;
            _win.Show();
            _win.Hide();
            _win.Opacity = 1;
            _win.ShowActivated = true;

            // Dedicated thread for WH_KEYBOARD_LL so WPF render never stalls OS key hook
            Thread hookThread = new Thread(RunHookThread) { IsBackground = true };
            hookThread.Start();

            Thread stdinThread = new Thread(() =>
            {
                try
                {
                    string line;
                    while ((line = Console.In.ReadLine()) != null)
                    {
                        string cmd = line.Trim();
                        if (cmd.Length == 0) continue;
                        if (cmd == "QUIT")
                        {
                            _win.Dispatcher.BeginInvoke(new Action(() => _app.Shutdown()));
                            break;
                        }
                        if (cmd == "SHOW")
                        {
                            _win.Dispatcher.BeginInvoke(new Action(() =>
                            {
                                IntPtr fg = PendingPrevFg != IntPtr.Zero ? PendingPrevFg : GetForegroundWindow();
                                PendingPrevFg = IntPtr.Zero;
                                _win.ShowSpotlight(fg);
                            }));
                        }
                        else if (cmd == "HIDE")
                        {
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.HideSpotlight(false)));
                        }
                        else if (cmd == "TOGGLE")
                        {
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.ToggleFromHotkey(GetForegroundWindow())));
                        }
                        else if (cmd == "RELOAD")
                        {
                            _win.LoadCatalogAsync(_catalogPath);
                        }
                        else if (cmd.StartsWith("SET_FX:"))
                        {
                            bool on = cmd.Substring(7).Trim() != "0";
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.SetFxEnabled(on, false)));
                        }
                        else if (cmd.StartsWith("SET_ANIM:"))
                        {
                            bool on = cmd.Substring(9).Trim() != "0";
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.SetAnimateOpen(on)));
                        }
                        else if (cmd.StartsWith("SET_CURSOR:"))
                        {
                            bool on = cmd.Substring(11).Trim() != "0";
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.SetFollowCursor(on)));
                        }
                        else if (cmd.StartsWith("SET_COMBO:"))
                        {
                            string nextCombo = cmd.Substring(10).Trim();
                            ParseCombo(nextCombo);
                            _win.Dispatcher.BeginInvoke(new Action(() => _win.SetShortcutLabel(nextCombo)));
                        }
                        else if (cmd.StartsWith("SET_ENABLED:"))
                        {
                            bool en = cmd.Substring(12).Trim() != "0";
                            HotkeyEnabled = en;
                            if (!en) _win.Dispatcher.BeginInvoke(new Action(() => _win.HideSpotlight(false)));
                        }
                    }
                }
                catch { }
                try { _win.Dispatcher.BeginInvoke(new Action(() => _app.Shutdown())); } catch { }
            });
            stdinThread.IsBackground = true;
            stdinThread.Start();

            if (_parentPid > 0)
            {
                Thread pidThread = new Thread(() =>
                {
                    while (true)
                    {
                        Thread.Sleep(1000);
                        try
                        {
                            Process pp = Process.GetProcessById(_parentPid);
                            if (pp.HasExited) break;
                        }
                        catch { break; }
                    }
                    try { _win.Dispatcher.BeginInvoke(new Action(() => _app.Shutdown())); } catch { }
                });
                pidThread.IsBackground = true;
                pidThread.Start();
            }

            _app.Run();
            return 0;
        }
    }

    public sealed class SearchWindow : Window
    {
        private const int MAX_SLOTS = 3;
        private const double BASE_BAR_H = 46;
        private const double CHIPS_H = 28;
        private const double ROW_H = 38;
        private const double FOOTER_H = 24;
        private const double OUTER_PAD = 4;

        private sealed class RowSlot
        {
            public Border Root;
            public Border BadgeBox;
            public TextBlock BadgeText;
            public TextBlock TitleText;
            public TextBlock SubText;
            public Border KbdBox;
            public TextBlock KbdText;
            public int MatchIndex = -1;
        }

        private readonly Border _outerFrame;
        private readonly ScaleTransform _openScale = new ScaleTransform(1.0, 1.0);
        private readonly TextBox _input;
        private readonly TextBlock _placeholder;
        private readonly Border _resultsWrap;
        private readonly StackPanel _chipsPanel;
        private readonly TextBlock _countLbl;
        private readonly StackPanel _rowsPanel;
        private readonly TextBlock _emptyMsg;
        private readonly Border _footBar;
        private readonly TextBlock _shortcutLbl;
        private readonly RowSlot[] _slots = new RowSlot[MAX_SLOTS];
        private readonly Dictionary<string, Border> _chips = new Dictionary<string, Border>();

        private volatile CatalogItem[] _items = new CatalogItem[0];
        private readonly List<CatalogItem> _matches = new List<CatalogItem>(64);
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };

        private bool _fxEnabled;
        private bool _animateOpen = true;
        private bool _followCursor = true;
        private string _activeFilter = "all";
        private int _selectedIdx = 0;
        private int _scrollOffset = 0;
        private int _totalHitsCount = 0;
        private string _currentQueryL = "";
        private IntPtr _selfHwnd = IntPtr.Zero;
        private IntPtr _restoreHwnd = IntPtr.Zero;
        public volatile bool IsVisibleFlag = false;
        private DateTime _shownAt = DateTime.MinValue;
        private int _loadTicket = 0;
        private double _anchorCursorTop = 0;
        private double _workTop = 0;
        private double _workBottom = 1080;
        private double _lastClipW = -1;
        private double _lastClipH = -1;
        private readonly System.Windows.Threading.DispatcherTimer _fgWatchTimer;

        private static readonly Brush BgDark = Freeze(new SolidColorBrush(Color.FromRgb(22, 22, 24)));
        private static readonly Brush SurfaceDark = Freeze(new SolidColorBrush(Color.FromRgb(30, 30, 34)));
        private static readonly Brush BorderSubtle = Freeze(new SolidColorBrush(Color.FromRgb(42, 42, 48)));
        private static readonly Brush DividerBrush = Freeze(new SolidColorBrush(Color.FromArgb(24, 255, 255, 255)));
        private static readonly Brush TextPrimary = Freeze(new SolidColorBrush(Color.FromRgb(242, 242, 244)));
        private static readonly Brush TextMuted = Freeze(new SolidColorBrush(Color.FromRgb(146, 146, 154)));
        private static readonly Brush TextFaint = Freeze(new SolidColorBrush(Color.FromRgb(102, 102, 110)));
        private static readonly Brush AccentBrush = Freeze(new SolidColorBrush(Color.FromRgb(255, 90, 31)));
        private static readonly Brush HighlightBrush = Freeze(new SolidColorBrush(Color.FromRgb(255, 177, 138)));
        private static readonly Brush RowSelBg = Freeze(new SolidColorBrush(Color.FromRgb(42, 51, 66)));
        private static readonly Brush RowHoverBg = Freeze(new SolidColorBrush(Color.FromRgb(34, 36, 42)));
        private static readonly Brush FxOnBg = Freeze(new SolidColorBrush(Color.FromArgb(42, 61, 220, 132)));
        private static readonly Brush FxOnBorder = Freeze(new SolidColorBrush(Color.FromArgb(115, 61, 220, 132)));
        private static readonly Brush FxOnText = Freeze(new SolidColorBrush(Color.FromRgb(125, 240, 175)));
        private static readonly Brush FxOnDot = Freeze(new SolidColorBrush(Color.FromRgb(61, 220, 132)));
        private static readonly Brush FxOffBg = Freeze(new SolidColorBrush(Color.FromArgb(16, 255, 255, 255)));
        private static readonly Brush FxOffBorder = Freeze(new SolidColorBrush(Color.FromArgb(32, 255, 255, 255)));
        private static readonly Brush ChipSelBg = Freeze(new SolidColorBrush(Color.FromArgb(40, 255, 90, 31)));
        private static readonly Brush ChipSelBorder = Freeze(new SolidColorBrush(Color.FromArgb(115, 255, 90, 31)));

        private static readonly Brush PresetBg = Freeze(new SolidColorBrush(Color.FromArgb(42, 168, 121, 224)));
        private static readonly Brush PresetFg = Freeze(new SolidColorBrush(Color.FromRgb(202, 164, 245)));
        private static readonly Brush EffectBg = Freeze(new SolidColorBrush(Color.FromArgb(38, 74, 158, 255)));
        private static readonly Brush EffectFg = Freeze(new SolidColorBrush(Color.FromRgb(123, 185, 255)));
        private static readonly Brush TransBg = Freeze(new SolidColorBrush(Color.FromArgb(38, 47, 194, 154)));
        private static readonly Brush TransFg = Freeze(new SolidColorBrush(Color.FromRgb(90, 216, 181)));
        private static readonly Brush ToolBg = Freeze(new SolidColorBrush(Color.FromArgb(40, 255, 90, 31)));
        private static readonly Brush ToolFg = Freeze(new SolidColorBrush(Color.FromRgb(255, 142, 98)));

        private static readonly BackEase OpenBounceEase = Freeze(new BackEase { EasingMode = EasingMode.EaseOut, Amplitude = 0.36 });
        private static readonly QuadraticEase OpenFadeEase = Freeze(new QuadraticEase { EasingMode = EasingMode.EaseOut });

        private static T Freeze<T>(T f) where T : Freezable { if (f.CanFreeze) f.Freeze(); return f; }

        public SearchWindow(string catalogPath, bool fxEnabled, bool animateOpen, bool followCursor, string comboLabel)
        {
            _fxEnabled = fxEnabled;
            _animateOpen = animateOpen;
            _followCursor = followCursor;

            Title = "openSearch";
            WindowStartupLocation = WindowStartupLocation.Manual;
            Width = 440;
            Height = BASE_BAR_H + OUTER_PAD * 2 + 2;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.NoResize;
            ShowInTaskbar = false;
            Topmost = true;
            UseLayoutRounding = true;
            SnapsToDevicePixels = true;

            // Clean rounded card WITHOUT slow CPU DropShadowEffect blur or bright white edge seams
            _outerFrame = new Border
            {
                Margin = new Thickness(OUTER_PAD),
                CornerRadius = new CornerRadius(16),
                Background = BgDark,
                BorderBrush = BorderSubtle,
                BorderThickness = new Thickness(1),
                ClipToBounds = true,
                RenderTransformOrigin = new Point(0.5, 0.5),
                RenderTransform = _openScale
            };
            Border outerFrame = _outerFrame;

            StackPanel root = new StackPanel { Orientation = Orientation.Vertical };
            root.SizeChanged += (s, e) =>
            {
                if (e.NewSize.Width > 0 && e.NewSize.Height > 0 &&
                    (Math.Abs(e.NewSize.Width - _lastClipW) > 0.5 || Math.Abs(e.NewSize.Height - _lastClipH) > 0.5))
                {
                    _lastClipW = e.NewSize.Width;
                    _lastClipH = e.NewSize.Height;
                    var clip = new RectangleGeometry(new Rect(0, 0, _lastClipW, _lastClipH), 15, 15);
                    if (clip.CanFreeze) clip.Freeze();
                    root.Clip = clip;
                }
            };

            // ── Top Search Input Row ──
            Border topRow = new Border
            {
                Height = BASE_BAR_H,
                CornerRadius = new CornerRadius(15, 15, 0, 0),
                Background = SurfaceDark,
                Padding = new Thickness(14, 0, 10, 0)
            };

            Grid barGrid = new Grid();
            barGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            barGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            barGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            System.Windows.Shapes.Path mag = new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse("M 11.5 6.5 A 5 5 0 1 1 1.5 6.5 A 5 5 0 1 1 11.5 6.5 M 10.2 10.2 L 14.5 14.5"),
                Stroke = TextMuted,
                StrokeThickness = 1.7,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                Width = 16,
                Height = 16,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 1, 10, 0)
            };
            Grid.SetColumn(mag, 0);
            barGrid.Children.Add(mag);

            Grid inputBoxWrap = new Grid { VerticalAlignment = VerticalAlignment.Center };
            _placeholder = new TextBlock
            {
                Text = "Search tools, effects, presets...",
                Foreground = TextFaint,
                FontSize = 13.5,
                VerticalAlignment = VerticalAlignment.Center,
                IsHitTestVisible = false
            };
            _input = new TextBox
            {
                Background = Brushes.Transparent,
                BorderThickness = new Thickness(0),
                Foreground = TextPrimary,
                CaretBrush = AccentBrush,
                SelectionBrush = RowSelBg,
                FontSize = 14.5,
                FontWeight = FontWeights.Medium,
                VerticalContentAlignment = VerticalAlignment.Center,
                Padding = new Thickness(0)
            };
            inputBoxWrap.Children.Add(_placeholder);
            inputBoxWrap.Children.Add(_input);
            Grid.SetColumn(inputBoxWrap, 1);
            barGrid.Children.Add(inputBoxWrap);

            Border refBtn = new Border
            {
                Width = 26,
                Height = 26,
                CornerRadius = new CornerRadius(6),
                Background = Brushes.Transparent,
                Cursor = Cursors.Hand,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(6, 0, 0, 0),
                ToolTip = "Refresh Effects & Presets"
            };
            TextBlock refIcon = new TextBlock
            {
                Text = "\u21BB",
                Foreground = TextMuted,
                FontSize = 14,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center
            };
            refBtn.Child = refIcon;
            refBtn.MouseEnter += (s, e) => { refBtn.Background = FxOffBg; refIcon.Foreground = TextPrimary; };
            refBtn.MouseLeave += (s, e) => { refBtn.Background = Brushes.Transparent; refIcon.Foreground = TextMuted; };
            refBtn.MouseLeftButtonDown += (s, e) =>
            {
                e.Handled = true;
                Program.Emit("REFRESH");
                _input.Focus();
            };
            Grid.SetColumn(refBtn, 2);
            barGrid.Children.Add(refBtn);

            topRow.Child = barGrid;
            root.Children.Add(topRow);

            // ── Results Panel (HIDDEN until user types!) ──
            _resultsWrap = new Border
            {
                Visibility = Visibility.Collapsed,
                BorderBrush = DividerBrush,
                BorderThickness = new Thickness(0, 1, 0, 0),
                Background = BgDark
            };
            StackPanel resStack = new StackPanel { Orientation = Orientation.Vertical };

            Grid filterRow = new Grid { Height = CHIPS_H, Margin = new Thickness(12, 0, 12, 0) };
            filterRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            filterRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            _chipsPanel = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
            AddChip("all", "All");
            AddChip("preset", "Presets");
            AddChip("effect", "Effects");
            AddChip("transition", "Transitions");
            AddChip("tool", "Tools");
            Grid.SetColumn(_chipsPanel, 0);
            filterRow.Children.Add(_chipsPanel);

            _countLbl = new TextBlock
            {
                FontSize = 10.5,
                Foreground = TextFaint,
                VerticalAlignment = VerticalAlignment.Center
            };
            Grid.SetColumn(_countLbl, 1);
            filterRow.Children.Add(_countLbl);
            resStack.Children.Add(filterRow);

            // Virtualized fixed-pool rows container (ZERO dynamic ScrollBar/white scrollbar!)
            _rowsPanel = new StackPanel
            {
                Orientation = Orientation.Vertical,
                Margin = new Thickness(6, 0, 6, 4)
            };
            for (int i = 0; i < MAX_SLOTS; i++)
            {
                _slots[i] = CreateSlot(i);
                _rowsPanel.Children.Add(_slots[i].Root);
            }

            _emptyMsg = new TextBlock
            {
                Visibility = Visibility.Collapsed,
                Foreground = TextMuted,
                FontSize = 12,
                Height = ROW_H,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                Padding = new Thickness(0, 12, 0, 0)
            };
            _rowsPanel.Children.Add(_emptyMsg);
            resStack.Children.Add(_rowsPanel);

            _footBar = new Border
            {
                Height = FOOTER_H,
                CornerRadius = new CornerRadius(0, 0, 15, 15),
                BorderBrush = DividerBrush,
                BorderThickness = new Thickness(0, 1, 0, 0),
                Background = Freeze(new SolidColorBrush(Color.FromRgb(18, 18, 20))),
                Padding = new Thickness(12, 0, 12, 0)
            };
            Grid footGrid = new Grid();
            footGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            footGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            footGrid.Children.Add(new TextBlock
            {
                Text = "Enter: Apply  \u00b7  \u2191/\u2193: Select  \u00b7  Tab: Filter  \u00b7  Esc: Close",
                FontSize = 10.5,
                Foreground = TextFaint,
                VerticalAlignment = VerticalAlignment.Center
            });
            _shortcutLbl = new TextBlock
            {
                Text = comboLabel ?? "",
                FontSize = 10.5,
                Foreground = TextMuted,
                VerticalAlignment = VerticalAlignment.Center
            };
            Grid.SetColumn(_shortcutLbl, 1);
            footGrid.Children.Add(_shortcutLbl);
            _footBar.Child = footGrid;
            resStack.Children.Add(_footBar);

            _resultsWrap.Child = resStack;
            root.Children.Add(_resultsWrap);

            outerFrame.Child = root;
            Content = outerFrame;

            _input.TextChanged += (s, e) =>
            {
                string txt = _input.Text ?? "";
                _placeholder.Visibility = txt.Length > 0 ? Visibility.Collapsed : Visibility.Visible;
                _selectedIdx = 0;
                _scrollOffset = 0;
                RefreshResults();
            };

            PreviewKeyDown += OnWindowKeyDown;
            PreviewMouseWheel += (s, e) =>
            {
                if (_matches.Count <= MAX_SLOTS) return;
                int step = e.Delta < 0 ? 1 : -1;
                int maxOff = Math.Max(0, _matches.Count - MAX_SLOTS);
                _scrollOffset = Math.Max(0, Math.Min(maxOff, _scrollOffset + step));
                if (_selectedIdx < _scrollOffset) _selectedIdx = _scrollOffset;
                if (_selectedIdx >= _scrollOffset + MAX_SLOTS) _selectedIdx = _scrollOffset + MAX_SLOTS - 1;
                PaintSlots();
            };
            _fgWatchTimer = new System.Windows.Threading.DispatcherTimer
            {
                Interval = TimeSpan.FromMilliseconds(150)
            };
            _fgWatchTimer.Tick += (s, e) =>
            {
                if (Visibility != Visibility.Visible) { _fgWatchTimer.Stop(); return; }
                if ((DateTime.UtcNow - _shownAt).TotalMilliseconds < 250) return;
                IntPtr fg;
                if (!Program.IsPremiereOrSelfForeground(out fg))
                {
                    HideSpotlight(false);
                }
            };

            Deactivated += (s, e) =>
            {
                if ((DateTime.UtcNow - _shownAt).TotalMilliseconds > 220 && Visibility == Visibility.Visible)
                {
                    HideSpotlight(false);
                }
            };

            SourceInitialized += (s, e) =>
            {
                _selfHwnd = new WindowInteropHelper(this).Handle;
                Program.ApplyToolWindowStyle(_selfHwnd);
            };

            SyncChipsUI();
            LoadCatalogAsync(catalogPath);
        }

        private RowSlot CreateSlot(int slotIdx)
        {
            RowSlot slot = new RowSlot();
            Border row = new Border
            {
                Height = ROW_H,
                CornerRadius = new CornerRadius(7),
                Background = Brushes.Transparent,
                BorderBrush = Brushes.Transparent,
                BorderThickness = new Thickness(2, 0, 0, 0),
                Padding = new Thickness(10, 0, 10, 0),
                Margin = new Thickness(0, 1, 0, 1),
                Cursor = Cursors.Hand,
                Visibility = Visibility.Collapsed
            };

            Grid g = new Grid();
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            g.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

            Border badgeBox = new Border
            {
                CornerRadius = new CornerRadius(4),
                MinWidth = 46,
                Padding = new Thickness(6, 2, 6, 2),
                Margin = new Thickness(0, 0, 10, 0),
                VerticalAlignment = VerticalAlignment.Center
            };
            TextBlock badgeTb = new TextBlock
            {
                FontSize = 9.5,
                FontWeight = FontWeights.Bold,
                HorizontalAlignment = HorizontalAlignment.Center
            };
            badgeBox.Child = badgeTb;
            Grid.SetColumn(badgeBox, 0);
            g.Children.Add(badgeBox);

            StackPanel textCol = new StackPanel { Orientation = Orientation.Vertical, VerticalAlignment = VerticalAlignment.Center };
            TextBlock titleTb = new TextBlock
            {
                FontSize = 12.5,
                FontWeight = FontWeights.Medium,
                Foreground = TextPrimary,
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            TextBlock subTb = new TextBlock
            {
                FontSize = 10.5,
                Foreground = TextFaint,
                TextTrimming = TextTrimming.CharacterEllipsis
            };
            textCol.Children.Add(titleTb);
            textCol.Children.Add(subTb);
            Grid.SetColumn(textCol, 1);
            g.Children.Add(textCol);

            Border kbdBox = new Border
            {
                CornerRadius = new CornerRadius(4),
                Background = FxOffBg,
                BorderBrush = FxOffBorder,
                BorderThickness = new Thickness(1),
                Padding = new Thickness(6, 2, 6, 2),
                Margin = new Thickness(8, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
                Visibility = Visibility.Collapsed
            };
            TextBlock kbdTb = new TextBlock { FontSize = 10.5, Foreground = TextMuted };
            kbdBox.Child = kbdTb;
            Grid.SetColumn(kbdBox, 2);
            g.Children.Add(kbdBox);

            row.Child = g;

            row.MouseEnter += (s, e) =>
            {
                if (slot.MatchIndex >= 0 && slot.MatchIndex < _matches.Count && slot.MatchIndex != _selectedIdx)
                {
                    _selectedIdx = slot.MatchIndex;
                    PaintSelectionBorders();
                }
            };
            row.MouseLeftButtonDown += (s, e) =>
            {
                e.Handled = true;
                if (slot.MatchIndex >= 0 && slot.MatchIndex < _matches.Count)
                {
                    ExecuteMatch(_matches[slot.MatchIndex]);
                }
            };

            slot.Root = row;
            slot.BadgeBox = badgeBox;
            slot.BadgeText = badgeTb;
            slot.TitleText = titleTb;
            slot.SubText = subTb;
            slot.KbdBox = kbdBox;
            slot.KbdText = kbdTb;
            return slot;
        }

        private void AddChip(string key, string label)
        {
            Border b = new Border
            {
                CornerRadius = new CornerRadius(5),
                BorderThickness = new Thickness(1),
                Padding = new Thickness(8, 2, 8, 2),
                Margin = new Thickness(0, 0, 4, 0),
                Cursor = Cursors.Hand
            };
            TextBlock tb = new TextBlock { Text = label, FontSize = 11 };
            b.Child = tb;
            b.MouseLeftButtonDown += (s, e) =>
            {
                e.Handled = true;
                if (!_fxEnabled && key != "all" && key != "tool") return;
                _activeFilter = key;
                _selectedIdx = 0;
                _scrollOffset = 0;
                SyncChipsUI();
                RefreshResults();
                _input.Focus();
            };
            _chips[key] = b;
            _chipsPanel.Children.Add(b);
        }

        public void SetShortcutLabel(string combo)
        {
            if (_shortcutLbl != null) _shortcutLbl.Text = combo ?? "";
        }

        public void SetAnimateOpen(bool enabled)
        {
            _animateOpen = enabled;
        }

        public void SetFollowCursor(bool enabled)
        {
            _followCursor = enabled;
        }

        public void SetFxEnabled(bool enabled, bool emitEvent)
        {
            _fxEnabled = enabled;
            if (!_fxEnabled && _activeFilter != "all" && _activeFilter != "tool") _activeFilter = "all";
            SyncChipsUI();
            RefreshResults();
            if (emitEvent) Program.Emit("FX:" + (_fxEnabled ? "1" : "0"));
        }

        private void SyncChipsUI()
        {
            foreach (var kv in _chips)
            {
                string key = kv.Key;
                Border b = kv.Value;
                TextBlock tb = (TextBlock)b.Child;
                bool dis = !_fxEnabled && key != "all" && key != "tool";
                bool act = key == _activeFilter;
                b.Opacity = dis ? 0.32 : 1.0;
                b.Background = act ? ChipSelBg : Brushes.Transparent;
                b.BorderBrush = act ? ChipSelBorder : Brushes.Transparent;
                tb.Foreground = act ? HighlightBrush : TextMuted;
                tb.FontWeight = act ? FontWeights.SemiBold : FontWeights.Normal;
            }
        }

        public void LoadCatalogAsync(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            int myTicket = Interlocked.Increment(ref _loadTicket);
            ThreadPool.QueueUserWorkItem(_ =>
            {
                try
                {
                    if (!File.Exists(path)) return;
                    string raw = File.ReadAllText(path, System.Text.Encoding.UTF8);
                    var serializer = new JavaScriptSerializer { MaxJsonLength = 64 * 1024 * 1024 };
                    object[] arr = serializer.DeserializeObject(raw) as object[];
                    if (arr == null) return;
                    var list = new List<CatalogItem>(arr.Length);
                    foreach (object obj in arr)
                    {
                        var d = obj as Dictionary<string, object>;
                        if (d == null) continue;
                        CatalogItem it = new CatalogItem
                        {
                            id = GetStr(d, "id"),
                            category = GetStr(d, "category"),
                            kind = GetStr(d, "kind"),
                            badge = GetStr(d, "badge"),
                            name = GetStr(d, "name"),
                            sub = GetStr(d, "sub"),
                            shortcut = GetStr(d, "shortcut"),
                            modeId = GetStr(d, "modeId"),
                            fxName = GetStr(d, "fxName"),
                            filePath = GetStr(d, "filePath"),
                            dataRef = GetStr(d, "dataRef"),
                            byteHint = GetLong(d, "byteHint")
                        };
                        it.nameL = it.name.ToLowerInvariant();
                        it.subL = it.sub.ToLowerInvariant();
                        it.initials = BuildInitials(it.nameL);
                        list.Add(it);
                    }
                    if (myTicket != Volatile.Read(ref _loadTicket)) return;
                    _items = list.ToArray();
                    Dispatcher.BeginInvoke(new Action(() =>
                    {
                        if (_resultsWrap.Visibility == Visibility.Visible) RefreshResults();
                    }));
                }
                catch { }
            });
        }

        private static string BuildInitials(string nameL)
        {
            if (string.IsNullOrEmpty(nameL)) return "";
            char[] buf = new char[16];
            int n = 0;
            bool start = true;
            for (int i = 0; i < nameL.Length && n < buf.Length; i++)
            {
                char ch = nameL[i];
                if (char.IsLetterOrDigit(ch))
                {
                    if (start) { buf[n++] = ch; start = false; }
                }
                else
                {
                    start = true;
                }
            }
            return new string(buf, 0, n);
        }

        private static string GetStr(Dictionary<string, object> d, string k)
        {
            object v;
            return (d.TryGetValue(k, out v) && v != null) ? Convert.ToString(v) : "";
        }

        private static long GetLong(Dictionary<string, object> d, string k)
        {
            object v;
            if (!d.TryGetValue(k, out v) || v == null) return 0;
            try { return Convert.ToInt64(v); } catch { return 0; }
        }

        public void ToggleFromHotkey(IntPtr prevForeground)
        {
            if (Visibility == Visibility.Visible) HideSpotlight(true);
            else
            {
                Program.PendingPrevFg = prevForeground;
                Program.Emit("CHECK_OPEN");
            }
        }

        public void ShowSpotlight(IntPtr prevForeground)
        {
            if (_selfHwnd == IntPtr.Zero) _selfHwnd = new WindowInteropHelper(this).Handle;
            if (prevForeground != IntPtr.Zero && prevForeground != _selfHwnd) _restoreHwnd = prevForeground;

            try
            {
                System.Drawing.Point cur = System.Windows.Forms.Cursor.Position;
                System.Windows.Forms.Screen scr = System.Windows.Forms.Screen.FromPoint(cur);
                var area = scr.WorkingArea;
                double dpiX, dpiY;
                Program.GetDpiAtPoint(cur, out dpiX, out dpiY);
                double workLeft = area.Left / dpiX;
                _workTop = area.Top / dpiY;
                double workRight = area.Right / dpiX;
                _workBottom = area.Bottom / dpiY;

                double curX = cur.X / dpiX;
                double curY = cur.Y / dpiY;
                double compactH = BASE_BAR_H + OUTER_PAD * 2 + 2;

                double targetLeft, targetTop;
                if (_followCursor)
                {
                    targetLeft = curX - 24;
                    targetTop = curY - 24;
                }
                else
                {
                    targetLeft = workLeft + (workRight - workLeft - Width) * 0.5;
                    targetTop = _workTop + (_workBottom - _workTop) * 0.24;
                }
                if (targetLeft + Width > workRight - 8) targetLeft = workRight - Width - 8;
                if (targetLeft < workLeft + 8) targetLeft = workLeft + 8;
                if (targetTop + compactH > _workBottom - 8) targetTop = _workBottom - compactH - 8;
                if (targetTop < _workTop + 8) targetTop = _workTop + 8;

                _anchorCursorTop = targetTop;
                Left = targetLeft;
                Top = targetTop;
            }
            catch { }

            _selectedIdx = 0;
            _scrollOffset = 0;
            _currentQueryL = "";
            if (_input.Text.Length > 0) _input.Text = "";
            _placeholder.Visibility = Visibility.Visible;
            CollapseResults();

            if (_animateOpen)
            {
                _openScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
                _openScale.BeginAnimation(ScaleTransform.ScaleYProperty, null);
                _outerFrame.BeginAnimation(OpacityProperty, null);
                _openScale.ScaleX = 0.90;
                _openScale.ScaleY = 0.90;
                _outerFrame.Opacity = 0;
            }
            else
            {
                _openScale.BeginAnimation(ScaleTransform.ScaleXProperty, null);
                _openScale.BeginAnimation(ScaleTransform.ScaleYProperty, null);
                _outerFrame.BeginAnimation(OpacityProperty, null);
                _openScale.ScaleX = 1.0;
                _openScale.ScaleY = 1.0;
                _outerFrame.Opacity = 1.0;
            }

            _shownAt = DateTime.UtcNow;
            IsVisibleFlag = true;
            ShowActivated = true;
            Show();

            if (_animateOpen)
            {
                var sx = new DoubleAnimation(0.93, 1.0, TimeSpan.FromMilliseconds(170)) { EasingFunction = OpenBounceEase };
                var sy = new DoubleAnimation(0.93, 1.0, TimeSpan.FromMilliseconds(170)) { EasingFunction = OpenBounceEase };
                var op = new DoubleAnimation(0.0, 1.0, TimeSpan.FromMilliseconds(90)) { EasingFunction = OpenFadeEase };
                Timeline.SetDesiredFrameRate(sx, 60);
                Timeline.SetDesiredFrameRate(sy, 60);
                Timeline.SetDesiredFrameRate(op, 60);
                _openScale.BeginAnimation(ScaleTransform.ScaleXProperty, sx);
                _openScale.BeginAnimation(ScaleTransform.ScaleYProperty, sy);
                _outerFrame.BeginAnimation(OpacityProperty, op);
            }
            if (_selfHwnd == IntPtr.Zero) _selfHwnd = new WindowInteropHelper(this).Handle;
            Program.ApplyToolWindowStyle(_selfHwnd);
            if (_restoreHwnd != IntPtr.Zero && _restoreHwnd != _selfHwnd)
                Program.SetOwnerHwnd(_selfHwnd, _restoreHwnd);
            _fgWatchTimer.Start();
            if (_selfHwnd != IntPtr.Zero) Program.ForceForegroundWindow(_selfHwnd);
            Activate();
            _input.Focus();
            Keyboard.Focus(_input);
            Dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Input, new Action(() =>
            {
                if (Visibility != Visibility.Visible) return;
                if (_selfHwnd != IntPtr.Zero) Program.ForceForegroundWindow(_selfHwnd);
                Activate();
                _input.Focus();
                Keyboard.Focus(_input);
            }));
        }

        public void HideSpotlight(bool restoreFocus)
        {
            _fgWatchTimer.Stop();
            IsVisibleFlag = false;
            if (_selfHwnd != IntPtr.Zero) Program.SetOwnerHwnd(_selfHwnd, IntPtr.Zero);
            if (Visibility != Visibility.Visible) return;
            Hide();
            if (_input.Text.Length > 0) _input.Text = "";
            CollapseResults();
            if (restoreFocus && _restoreHwnd != IntPtr.Zero)
            {
                try { Program.ForceForegroundWindow(_restoreHwnd); } catch { }
            }
        }

        private void ApplyDynamicHeightAndClamp(double nextH)
        {
            double wantTop = _anchorCursorTop;
            if (wantTop + nextH > _workBottom - 8) wantTop = _workBottom - nextH - 8;
            if (wantTop < _workTop + 8) wantTop = _workTop + 8;
            if (Math.Abs(Height - nextH) > 0.5) Height = nextH;
            if (Math.Abs(Top - wantTop) > 0.5) Top = wantTop;
        }

        private void CollapseResults()
        {
            _resultsWrap.Visibility = Visibility.Collapsed;
            _matches.Clear();
            for (int i = 0; i < MAX_SLOTS; i++)
            {
                _slots[i].MatchIndex = -1;
                _slots[i].Root.Visibility = Visibility.Collapsed;
            }
            _emptyMsg.Visibility = Visibility.Collapsed;
            ApplyDynamicHeightAndClamp(BASE_BAR_H + OUTER_PAD * 2 + 2);
        }

        // Focused, high-precision scorer: ZERO noisy scattered single-char matches
        private static int ScoreItem(CatalogItem it, string qL, string[] tokens)
        {
            string nameL = it.nameL;
            if (nameL.Length == 0) return -1;

            if (tokens.Length == 1)
            {
                if (qL.Length == 1)
                {
                    if (nameL.StartsWith(qL, StringComparison.Ordinal)) return 8500 - nameL.Length;
                    int wi1 = nameL.IndexOf(" " + qL, StringComparison.Ordinal);
                    if (wi1 >= 0) return 7000 - wi1 - nameL.Length;
                    return -1;
                }
                if (nameL == qL) return 10000;
                if (nameL.StartsWith(qL, StringComparison.Ordinal)) return 8500 - nameL.Length;
                int wi = nameL.IndexOf(" " + qL, StringComparison.Ordinal);
                if (wi >= 0) return 7200 - wi * 2 - nameL.Length;
                int subI = nameL.IndexOf(qL, StringComparison.Ordinal);
                if (subI >= 0) return 6000 - subI * 3 - nameL.Length;
                if (it.initials.StartsWith(qL, StringComparison.Ordinal)) return 4600 - nameL.Length;
                return -1;
            }

            // Multi-word AND search: all words must appear in item name (or folder for presets)
            bool allInName = true;
            for (int t = 0; t < tokens.Length; t++)
            {
                if (nameL.IndexOf(tokens[t], StringComparison.Ordinal) < 0)
                {
                    allInName = false;
                    if (it.subL.IndexOf(tokens[t], StringComparison.Ordinal) < 0) return -1;
                }
            }
            return (allInName ? 5600 : 3200) - nameL.Length;
        }

        private struct ScoredMatch
        {
            public CatalogItem Item;
            public int Score;
        }

        private void RefreshResults()
        {
            string q = (_input.Text ?? "").Trim();
            if (q.Length == 0)
            {
                CollapseResults();
                return;
            }

            _currentQueryL = q.ToLowerInvariant();
            string[] tokens = _currentQueryL.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
            CatalogItem[] snap = _items;

            var hits = new List<ScoredMatch>(48);
            for (int i = 0; i < snap.Length; i++)
            {
                CatalogItem it = snap[i];
                if (!_fxEnabled && it.category != "tool") continue;
                if (_activeFilter != "all" && it.category != _activeFilter) continue;
                int sc = ScoreItem(it, _currentQueryL, tokens);
                if (sc >= 0) hits.Add(new ScoredMatch { Item = it, Score = sc });
            }

            hits.Sort((a, b) =>
            {
                int cmp = b.Score.CompareTo(a.Score);
                return cmp != 0 ? cmp : string.Compare(a.Item.name, b.Item.name, StringComparison.OrdinalIgnoreCase);
            });

            _matches.Clear();
            _totalHitsCount = hits.Count;
            int cap = Math.Min(50, hits.Count);
            for (int i = 0; i < cap; i++) _matches.Add(hits[i].Item);

            UpdateCountLabel();
            _resultsWrap.Visibility = Visibility.Visible;

            if (_matches.Count == 0)
            {
                for (int i = 0; i < MAX_SLOTS; i++)
                {
                    _slots[i].MatchIndex = -1;
                    _slots[i].Root.Visibility = Visibility.Collapsed;
                }
                _emptyMsg.Text = "No matches for \"" + q + "\"" + (!_fxEnabled ? "  (Effects & Presets is off)" : "");
                _emptyMsg.Visibility = Visibility.Visible;
                ApplyDynamicHeightAndClamp(BASE_BAR_H + CHIPS_H + ROW_H + FOOTER_H + OUTER_PAD * 2 + 12);
                return;
            }

            _emptyMsg.Visibility = Visibility.Collapsed;
            if (_selectedIdx >= _matches.Count) _selectedIdx = _matches.Count - 1;
            if (_selectedIdx < 0) _selectedIdx = 0;
            if (_scrollOffset > Math.Max(0, _matches.Count - MAX_SLOTS)) _scrollOffset = Math.Max(0, _matches.Count - MAX_SLOTS);

            int visCount = Math.Min(MAX_SLOTS, _matches.Count);
            ApplyDynamicHeightAndClamp(BASE_BAR_H + CHIPS_H + visCount * (ROW_H + 2) + FOOTER_H + OUTER_PAD * 2 + 10);
            PaintSlots();
        }

        private void UpdateCountLabel()
        {
            if (_matches.Count > MAX_SLOTS)
            {
                int first = _scrollOffset + 1;
                int last = Math.Min(_matches.Count, _scrollOffset + MAX_SLOTS);
                _countLbl.Text = first + "\u2013" + last + " of " + _totalHitsCount + "  \u2195";
            }
            else
            {
                _countLbl.Text = _totalHitsCount + (_totalHitsCount == 1 ? " match" : " matches");
            }
        }

        private void PaintSlots()
        {
            UpdateCountLabel();
            for (int i = 0; i < MAX_SLOTS; i++)
            {
                RowSlot slot = _slots[i];
                int mIdx = _scrollOffset + i;
                if (mIdx >= _matches.Count)
                {
                    slot.MatchIndex = -1;
                    slot.Root.Visibility = Visibility.Collapsed;
                    continue;
                }

                CatalogItem it = _matches[mIdx];
                slot.MatchIndex = mIdx;
                slot.Root.Visibility = Visibility.Visible;

                if (it.category == "preset") { slot.BadgeBox.Background = PresetBg; slot.BadgeText.Foreground = PresetFg; }
                else if (it.category == "effect") { slot.BadgeBox.Background = EffectBg; slot.BadgeText.Foreground = EffectFg; }
                else if (it.category == "transition") { slot.BadgeBox.Background = TransBg; slot.BadgeText.Foreground = TransFg; }
                else { slot.BadgeBox.Background = ToolBg; slot.BadgeText.Foreground = ToolFg; }
                slot.BadgeText.Text = (it.badge ?? "").ToUpperInvariant();

                SetTitleHighlightFast(slot.TitleText, it.name, _currentQueryL);
                if (!string.IsNullOrEmpty(it.sub))
                {
                    slot.SubText.Text = it.sub;
                    slot.SubText.Visibility = Visibility.Visible;
                }
                else
                {
                    slot.SubText.Visibility = Visibility.Collapsed;
                }

                if (!string.IsNullOrEmpty(it.shortcut))
                {
                    slot.KbdText.Text = it.shortcut;
                    slot.KbdBox.Visibility = Visibility.Visible;
                }
                else
                {
                    slot.KbdBox.Visibility = Visibility.Collapsed;
                }
            }
            PaintSelectionBorders();
        }

        private void PaintSelectionBorders()
        {
            for (int i = 0; i < MAX_SLOTS; i++)
            {
                RowSlot slot = _slots[i];
                if (slot.MatchIndex < 0) continue;
                bool sel = slot.MatchIndex == _selectedIdx;
                slot.Root.Background = sel ? RowSelBg : Brushes.Transparent;
                slot.Root.BorderBrush = sel ? AccentBrush : Brushes.Transparent;
            }
        }

        private static void SetTitleHighlightFast(TextBlock tb, string text, string qL)
        {
            tb.Inlines.Clear();
            if (string.IsNullOrEmpty(qL)) { tb.Text = text; return; }
            int idx = text.ToLowerInvariant().IndexOf(qL, StringComparison.Ordinal);
            if (idx >= 0)
            {
                if (idx > 0) tb.Inlines.Add(new Run(text.Substring(0, idx)));
                tb.Inlines.Add(new Run(text.Substring(idx, qL.Length)) { Foreground = HighlightBrush, FontWeight = FontWeights.Bold });
                if (idx + qL.Length < text.Length) tb.Inlines.Add(new Run(text.Substring(idx + qL.Length)));
            }
            else
            {
                tb.Text = text;
            }
        }

        private void SelectIndex(int idx)
        {
            if (_matches.Count == 0) return;
            _selectedIdx = ((idx % _matches.Count) + _matches.Count) % _matches.Count;
            if (_selectedIdx < _scrollOffset)
            {
                _scrollOffset = _selectedIdx;
                PaintSlots();
            }
            else if (_selectedIdx >= _scrollOffset + MAX_SLOTS)
            {
                _scrollOffset = _selectedIdx - MAX_SLOTS + 1;
                PaintSlots();
            }
            else
            {
                PaintSelectionBorders();
            }
        }

        private void ExecuteMatch(CatalogItem it)
        {
            HideSpotlight(true);
            var payload = new Dictionary<string, object>
            {
                { "id", it.id },
                { "category", it.category },
                { "kind", it.kind },
                { "name", it.name },
                { "modeId", it.modeId },
                { "fxName", it.fxName },
                { "filePath", it.filePath },
                { "dataRef", it.dataRef },
                { "byteHint", it.byteHint }
            };
            Program.Emit("RUN:" + _json.Serialize(payload));
        }

        private void OnWindowKeyDown(object sender, KeyEventArgs e)
        {
            bool ctrl = (Keyboard.Modifiers & ModifierKeys.Control) != 0;
            bool alt = (Keyboard.Modifiers & ModifierKeys.Alt) != 0;
            bool shift = (Keyboard.Modifiers & ModifierKeys.Shift) != 0;
            uint vk = Program.KeyToVk(e.Key);
            if (Program.IsModifierMatch(ctrl, alt, shift, vk))
            {
                e.Handled = true;
                HideSpotlight(true);
                return;
            }

            if (e.Key == Key.Escape)
            {
                e.Handled = true;
                HideSpotlight(true);
            }
            else if (e.Key == Key.Down)
            {
                e.Handled = true;
                SelectIndex(_selectedIdx + 1);
            }
            else if (e.Key == Key.Up)
            {
                e.Handled = true;
                SelectIndex(_selectedIdx - 1);
            }
            else if (e.Key == Key.PageDown)
            {
                e.Handled = true;
                SelectIndex(Math.Min(_matches.Count - 1, _selectedIdx + MAX_SLOTS));
            }
            else if (e.Key == Key.PageUp)
            {
                e.Handled = true;
                SelectIndex(Math.Max(0, _selectedIdx - MAX_SLOTS));
            }
            else if (e.Key == Key.Enter)
            {
                e.Handled = true;
                if (_matches.Count > 0 && _selectedIdx >= 0 && _selectedIdx < _matches.Count)
                {
                    ExecuteMatch(_matches[_selectedIdx]);
                }
            }
            else if (e.Key == Key.Tab && !alt && !ctrl)
            {
                e.Handled = true;
                string[] order = _fxEnabled ? new[] { "all", "preset", "effect", "transition", "tool" } : new[] { "all", "tool" };
                int cur = Array.IndexOf(order, _activeFilter);
                _activeFilter = order[(cur + 1) % order.Length];
                _selectedIdx = 0;
                _scrollOffset = 0;
                SyncChipsUI();
                RefreshResults();
            }
            else if (alt && (e.Key == Key.Tab || (e.Key == Key.System && e.SystemKey == Key.Tab)))
            {
                HideSpotlight(false);
            }
        }
    }
}
