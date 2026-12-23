using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("openClick Installer")]
[assembly: AssemblyDescription("Installs the openClick CEP extension for Adobe Premiere Pro")]
[assembly: AssemblyProduct("openClick")]
[assembly: AssemblyVersion("1.0.19.0")]
[assembly: AssemblyFileVersion("1.0.19.0")]

namespace OpenClickSetup
{
    static class Program
    {
        private const string ExtensionId = "com.openclick2";
        internal const string AppVersion = "1.0.19";
        private static readonly string[] RetiredIds = { "com.openclick", "com.openclick.probe" };

        [STAThread]
        static int Main(string[] args)
        {
            bool silent = false;
            bool uninstallMode = false;

            foreach (string arg in args)
            {
                string a = (arg ?? "").Trim().ToLowerInvariant();
                if (a == "/s" || a == "-s" || a == "--silent") silent = true;
                if (a == "--uninstall" || a == "/uninstall" || a == "-u") uninstallMode = true;
            }

            if (silent)
            {
                try
                {
                    if (uninstallMode) DoUninstall();
                    else DoInstall();
                    return 0;
                }
                catch
                {
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm(uninstallMode));
            return 0;
        }

        internal static string GetExtensionsRoot()
        {
            string appData = Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData);
            if (string.IsNullOrEmpty(appData))
            {
                throw new InvalidOperationException("Could not locate the user's AppData (Roaming) folder.");
            }
            return Path.Combine(appData, "Adobe", "CEP", "extensions");
        }

        internal static string GetInstallPath()
        {
            return Path.Combine(GetExtensionsRoot(), ExtensionId);
        }

        internal static bool IsPremiereRunning()
        {
            try
            {
                foreach (Process p in Process.GetProcesses())
                {
                    try
                    {
                        if (p.ProcessName.StartsWith("Adobe Premiere Pro", StringComparison.OrdinalIgnoreCase))
                        {
                            return true;
                        }
                    }
                    catch { }
                }
            }
            catch { }
            return false;
        }

        internal static void DoInstall()
        {
            string extRoot = GetExtensionsRoot();
            string dest = Path.Combine(extRoot, ExtensionId);
            Directory.CreateDirectory(extRoot);

            foreach (string oldId in RetiredIds)
            {
                string oldPath = Path.Combine(extRoot, oldId);
                if (Directory.Exists(oldPath))
                {
                    Directory.Delete(oldPath, true);
                }
            }

            if (Directory.Exists(dest))
            {
                Directory.Delete(dest, true);
            }
            Directory.CreateDirectory(dest);

            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream resStream = asm.GetManifestResourceStream("extension.zip"))
            {
                if (resStream == null)
                {
                    throw new InvalidOperationException("Embedded extension payload (extension.zip) is missing.");
                }
                using (ZipArchive archive = new ZipArchive(resStream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in archive.Entries)
                    {
                        if (string.IsNullOrEmpty(entry.Name)) continue;
                        string relPath = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                        string targetFile = Path.GetFullPath(Path.Combine(dest, relPath));
                        if (!targetFile.StartsWith(Path.GetFullPath(dest) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidOperationException("Invalid path in embedded archive: " + entry.FullName);
                        }
                        string parent = Path.GetDirectoryName(targetFile);
                        if (!string.IsNullOrEmpty(parent)) Directory.CreateDirectory(parent);
                        entry.ExtractToFile(targetFile, true);
                    }
                }
            }

            string manifest = Path.Combine(dest, "CSXS", "manifest.xml");
            if (!File.Exists(manifest))
            {
                throw new InvalidOperationException("Extraction finished, but CSXS\\manifest.xml is missing.");
            }

            for (int v = 9; v <= 16; v++)
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(@"Software\Adobe\CSXS." + v))
                {
                    if (key != null)
                    {
                        key.SetValue("PlayerDebugMode", "1", RegistryValueKind.String);
                    }
                }
            }

            try
            {
                string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string helperDir = Path.Combine(localAppData, "openClick");
                Directory.CreateDirectory(helperDir);
                string helperExe = Path.Combine(helperDir, "openClick-Setup.exe");
                string selfExe = Assembly.GetExecutingAssembly().Location;
                if (!string.Equals(Path.GetFullPath(selfExe), Path.GetFullPath(helperExe), StringComparison.OrdinalIgnoreCase))
                {
                    File.Copy(selfExe, helperExe, true);
                }

                using (RegistryKey uKey = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\openClick"))
                {
                    if (uKey != null)
                    {
                        uKey.SetValue("DisplayName", "openClick for Adobe Premiere Pro", RegistryValueKind.String);
                        uKey.SetValue("DisplayVersion", AppVersion, RegistryValueKind.String);
                        uKey.SetValue("Publisher", "openClick", RegistryValueKind.String);
                        uKey.SetValue("InstallLocation", dest, RegistryValueKind.String);
                        uKey.SetValue("UninstallString", "\"" + helperExe + "\" --uninstall", RegistryValueKind.String);
                        uKey.SetValue("NoModify", 1, RegistryValueKind.DWord);
                        uKey.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                    }
                }
            }
            catch { }
        }

        internal static void DoUninstall()
        {
            string dest = GetInstallPath();
            if (Directory.Exists(dest))
            {
                Directory.Delete(dest, true);
            }
            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\openClick", false);
            }
            catch { }
        }
    }

    sealed class CyberButton : Button
    {
        private bool _hover;
        private bool _pressed;
        private readonly Color _accent;
        private readonly bool _primary;

        public CyberButton(string text, Color accent, bool primary)
        {
            Text = text;
            FlatStyle = FlatStyle.Flat; BackColor=Color.FromArgb(12,16,27); _accent = accent;
            _primary = primary;
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Cursor = Cursors.Hand;
            Font = new Font("Segoe UI", 14, FontStyle.Bold, GraphicsUnit.Pixel);
            Size = new Size(140, 36);
        }

        protected override void OnMouseEnter(EventArgs e) { _hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { _hover = false; _pressed = false; Invalidate(); base.OnMouseLeave(e); }
        protected override void OnMouseDown(MouseEventArgs e) { if (e.Button == MouseButtons.Left) { _pressed = true; Invalidate(); } base.OnMouseDown(e); }
        protected override void OnMouseUp(MouseEventArgs e) { _pressed = false; Invalidate(); base.OnMouseUp(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            Rectangle r = new Rectangle(0, 0, Width - 1, Height - 1);
            int cut = 8;
            using (GraphicsPath path = CreateChamferPath(r, cut))
            {
                Color bg;
                Color fg;
                Color border;

                if (!Enabled)
                {
                    bg = Color.FromArgb(20, 23, 34);
                    fg = Color.FromArgb(80, 90, 110);
                    border = Color.FromArgb(40, 48, 68);
                }
                else if (_primary)
                {
                    bg = _pressed ? ControlPaint.Dark(_accent,0.12f) : (_hover ? ControlPaint.Light(_accent,0.24f) : _accent);
                    fg = Color.FromArgb(8, 10, 16);
                    border = ControlPaint.Light(_accent);
                }
                else
                {
                    bg = _pressed ? Color.FromArgb(30, 35, 52) : (_hover ? Color.FromArgb(26, 31, 48) : Color.FromArgb(17, 20, 31));
                    fg = _hover ? _accent : Color.FromArgb(215, 225, 240);
                    border = _hover ? _accent : Color.FromArgb(52, 64, 92);
                }

                using (SolidBrush br = new SolidBrush(bg)) g.FillPath(br, path);
                using (Pen pen = new Pen(border, _hover && Enabled ? 1.5f : 1f)) g.DrawPath(pen, path);

                if(Focused && ShowFocusCues) ControlPaint.DrawFocusRectangle(g,new Rectangle(5,5,Width-10,Height-10),fg,bg);
                TextRenderer.DrawText(g, Text, Font, r, fg, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);
            }
        }

        internal static GraphicsPath CreateChamferPath(Rectangle r, int cut)
        {
            GraphicsPath path = new GraphicsPath();
            path.AddLine(r.Left + cut, r.Top, r.Right, r.Top);
            path.AddLine(r.Right, r.Top, r.Right, r.Bottom - cut);
            path.AddLine(r.Right, r.Bottom - cut, r.Right - cut, r.Bottom);
            path.AddLine(r.Right - cut, r.Bottom, r.Left, r.Bottom);
            path.AddLine(r.Left, r.Bottom, r.Left, r.Top + cut);
            path.CloseFigure();
            return path;
        }
    }

    sealed class CyberProgressBar : Control
    {
        private int _value;
        public int Value
        {
            get { return _value; }
            set { _value = Math.Max(0, Math.Min(100, value)); Invalidate(); }
        }

        public CyberProgressBar()
        {
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
            Size = new Size(340, 16);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            Rectangle r = new Rectangle(0, 0, Width - 1, Height - 1);

            using (SolidBrush bg = new SolidBrush(Color.FromArgb(14, 17, 26)))
                g.FillRectangle(bg, r);
            using (Pen border = new Pen(Color.FromArgb(40, 54, 78), 1f))
                g.DrawRectangle(border, r);

            if (_value > 0)
            {
                int fillW = Math.Max(4, (int)((Width - 4) * (_value / 100.0)));
                Rectangle fillRect = new Rectangle(2, 2, fillW, Height - 4);
                using (LinearGradientBrush grad = new LinearGradientBrush(
                    fillRect,
                    Color.FromArgb(0, 240, 255),
                    Color.FromArgb(255, 46, 151),
                    LinearGradientMode.Horizontal))
                {
                    g.FillRectangle(grad, fillRect);
                }
            }

            // Segmented HUD ticks
            using (Pen tick = new Pen(Color.FromArgb(10, 12, 18), 2f))
            {
                for (int x = 16; x < Width - 4; x += 16)
                {
                    g.DrawLine(tick, x, 1, x, Height - 2);
                }
            }
        }
    }

    sealed class SetupForm : Form
    {
        private static readonly Color BgDark = Color.FromArgb(12, 16, 27);
        private static readonly Color CardBg = Color.FromArgb(17, 19, 28);
        private static readonly Color BorderDim = Color.FromArgb(38, 48, 70);
        private static readonly Color NeonCyan = Color.FromArgb(0, 240, 255);
        private static readonly Color NeonMagenta = Color.FromArgb(255, 46, 151);
        private static readonly Color NeonGreen = Color.FromArgb(0, 255, 136);
        private static readonly Color TextPrimary = Color.FromArgb(236, 242, 255);
        private static readonly Color TextMuted = Color.FromArgb(142, 154, 182);

        private readonly Image _brandIcon;
        private readonly CyberProgressBar _progressBar;
        private readonly CyberButton _installButton;
        private readonly CyberButton _uninstallButton;
        private readonly CyberButton _closeButton;
        private readonly Label _heading, _statusLabel;
        private readonly Label _pctLabel;
        private readonly Label _stateValueLabel;
        private readonly Label _pproValueLabel;
        private readonly Timer _statusTimer;

        [DllImport("user32.dll")]
        private static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        private static extern IntPtr SendMessage(IntPtr hWnd, int msg, int wParam, int lParam);

        public SetupForm(bool uninstallMode)
        {
            Text = "openClick Installer";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(762, 516);
            BackColor = BgDark;
            ForeColor = TextPrimary;
            Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            SetStyle(ControlStyles.AllPaintingInWmPaint | ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer, true);

            try
            {
                using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("icon.png"))
                {
                    if (s != null) _brandIcon = Image.FromStream(s);
                }
            }
            catch { }

            try { Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch { }

            bool installed = Directory.Exists(Program.GetInstallPath());
            Controls.Add(CreateHeaderButton("—", new Point(686, 12), (s,e)=>WindowState=FormWindowState.Minimized));
            Controls.Add(CreateHeaderButton("×", new Point(720, 12), (s,e)=>Close()));
            LabelAt("PREMIERE PRO   /   WINDOWS",320,49,390,19,11,NeonCyan,true);
            _heading=LabelAt(uninstallMode ? "Remove openClick" : installed ? "Update openClick" : "Install openClick",318,71,416,50,32,TextPrimary,false);
            LabelAt("16 timeline tools, openSearch and Graph Curve",320,122,420,26,15,TextMuted,false);
            LabelAt("Premiere Pro",320,170,155,24,14,TextPrimary,false);
            _pproValueLabel=LabelAt("",495,170,231,24,14,NeonGreen,true);
            LabelAt("Extension",320,201,151,24,14,TextPrimary,false);
            _stateValueLabel=LabelAt(installed?"Installed":"Not installed",495,201,231,24,14,TextPrimary,true);
            _stateValueLabel.TextAlign=_pproValueLabel.TextAlign=ContentAlignment.MiddleRight;
            LabelAt("Installation folder",320,248,320,22,14,TextMuted,false);
            var path=LabelAt(Program.GetInstallPath().Replace(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "%APPDATA%"),320,271,407,27,13,TextPrimary,true);
            path.AutoEllipsis=true;
            _pctLabel=LabelAt("0%",658,328,68,20,13,NeonCyan,true);
            _pctLabel.TextAlign=ContentAlignment.MiddleRight;
            LabelAt("Progress",320,326,210,22,14,TextMuted,false);
            _progressBar=new CyberProgressBar{Location=new Point(320,355),Size=new Size(406,10)};
            _statusLabel=LabelAt("",320,373,410,46,14,TextMuted,false);
            _installButton=new CyberButton(installed?"Update":"Install",NeonCyan,true){Location=new Point(540,435),Size=new Size(186,46),Visible=!uninstallMode};
            _uninstallButton=new CyberButton("Uninstall",NeonMagenta,uninstallMode){Location=new Point(uninstallMode?540:320,435),Size=new Size(uninstallMode?186:112,46),Enabled=installed};
            _closeButton=new CyberButton("Close",TextMuted,false){Location=new Point(uninstallMode?320:442,435),Size=new Size(88,46)};
            _installButton.Click+=OnInstallClick;
            _uninstallButton.Click+=OnUninstallClick;
            _closeButton.Click+=(s,e)=>Close();
            Controls.AddRange(new Control[]{_installButton,_uninstallButton,_closeButton,_progressBar});
            KeyPreview=true;
            KeyDown+=(s,e)=>{if(e.KeyCode==Keys.Escape)Close();};
            _statusTimer=new Timer{Interval=1500};
            EventHandler refresh=(s,e)=>{
                bool running=Program.IsPremiereRunning();
                _pproValueLabel.Text=running?"Running":"Closed";
                _pproValueLabel.ForeColor=running?Color.FromArgb(255,185,97):NeonGreen;
                if(_progressBar.Value==0 && !_statusLabel.Text.StartsWith("Error"))
                    _statusLabel.Text=running?"Close Premiere Pro before continuing.":uninstallMode?"Remove the extension from this Windows account.":"Setup enables CEP debug mode for this account.";
            };
            refresh(null,null);
            _statusTimer.Tick+=refresh;
            _statusTimer.Start();
            MouseDown+=OnDragForm;
            foreach(Control c in Controls) if(c is Label)c.MouseDown+=OnDragForm;
        }

        private Label LabelAt(string text,int x,int y,int w,int h,int px,Color color,bool mono)
        {
            var label=new Label {Text=text,Location=new Point(x,y),Size=new Size(w,h),UseMnemonic=false,
                ForeColor=color,BackColor=BgDark,TextAlign=ContentAlignment.MiddleLeft,
                Font=new Font(mono?"Consolas":"Segoe UI",px,px>25?FontStyle.Bold:FontStyle.Regular,GraphicsUnit.Pixel)};
            Controls.Add(label);
            return label;
        }


        private Button CreateHeaderButton(string text, Point loc, EventHandler onClick)
        {
            Button b = new Button
            {
                Text = text,
                Location = loc,
                Size = new Size(26, 22),
                FlatStyle = FlatStyle.Flat,
                BackColor = Color.FromArgb(16, 19, 28),
                ForeColor = TextMuted,
                Font = new Font("Consolas", 10f, FontStyle.Bold),
                Cursor = Cursors.Hand,
                TabStop = false
            };
            b.FlatAppearance.BorderSize = 1;
            b.FlatAppearance.BorderColor = BorderDim;
            b.MouseEnter += (s, e) => { b.ForeColor = NeonCyan; b.FlatAppearance.BorderColor = NeonCyan; };
            b.MouseLeave += (s, e) => { b.ForeColor = TextMuted; b.FlatAppearance.BorderColor = BorderDim; };
            b.Click += onClick;
            return b;
        }

        private void OnDragForm(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                ReleaseCapture();
                SendMessage(Handle, 0xA1, 0x2, 0);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g=e.Graphics;
            g.SmoothingMode=SmoothingMode.AntiAlias;
            var rail=new Rectangle(0,0,282,516);
            g.SetClip(rail);
            using(var sky=new LinearGradientBrush(new Rectangle(0,0,282,354),Color.FromArgb(6,12,31),Color.FromArgb(126,34,110),90f))
                g.FillRectangle(sky,0,0,282,354);
            var rng=new Random(73);
            for(int i=0;i<140;i++)g.FillRectangle(Brushes.LightSteelBlue,rng.Next(282),rng.Next(290),1,1);
            using(var sun=new LinearGradientBrush(new Rectangle(0,148,282,202),Color.FromArgb(255,197,96),Color.FromArgb(255,21,124),90f))
            {
                var clip=g.Save();
                using(var disc=new GraphicsPath()){
                    disc.AddEllipse(40,148,202,202);
                    g.SetClip(disc,CombineMode.Intersect);
                    g.FillRectangle(sun,0,148,282,65);
                    for(int i=0;i<13;i++)g.FillRectangle(sun,0,215+i*11,282,10-i*.55f);
                }
                g.Restore(clip);
            }
            // Three layers of towers frame the playhead at the horizon.
            for(int k=0;k<3;k++)
            using(var wall=new SolidBrush(new[]{Color.FromArgb(81,30,92),Color.FromArgb(31,22,65),Color.FromArgb(8,13,33)}[k]))
            using(var lights=new SolidBrush(Color.FromArgb(140,NeonCyan)))
            {
                for(int x=-8;x<282;){
                    int w=rng.Next(10,25);
                    int y=312+k*18-rng.Next(10,52)-(int)(Math.Pow(Math.Abs(x-132)/145.0,2)*rng.Next(68,150));
                    g.FillRectangle(wall,x,y,w,365-y);
                    g.FillRectangle(wall,x+3,y-6,w/2,6);
                    if(rng.Next(3)==0)g.FillRectangle(wall,x+5,y-29,1,30);
                    for(int a=x+3;a<x+w-2;a+=4)
                        for(int b=y+5;b<351;b+=6)
                            if(rng.Next(6)==0)g.FillRectangle(rng.Next(3)==0?Brushes.HotPink:(Brush)lights,a,b,2,2);
                    if(k==2)g.FillRectangle(lights,x,y,1,23);
                    x+=w+1;
                }
            }
            using(var floor=new SolidBrush(Color.FromArgb(6,12,27)))g.FillRectangle(floor,0,354,282,162);
            using(var grid=new Pen(Color.FromArgb(49,83,132))){
                for(int x=-900;x<1200;x+=85)g.DrawLine(grid,141,353,x,512);
                foreach(int y in new[]{355,359,366,378,398,430})g.DrawLine(grid,0,y,282,y);
            }
            using(var dark=new SolidBrush(Color.FromArgb(7,13,29)))g.FillRectangle(dark,0,427,282,90);
            for(int i=0;i<48;i++)g.FillRectangle(Brushes.SlateGray,i*6,428,1,i%5==0?9:4);
            for(int i=0;i<126;i++){
                int h=(int)(3+Math.Abs(Math.Sin(i*.14)*Math.Cos(i*.05))*rng.Next(9,40));
                g.FillRectangle(i<63?Brushes.Turquoise:Brushes.SlateGray,15+i*2,472-h/2,1,h);
            }
            g.FillRectangle(Brushes.White,141,428,1,73);
            g.FillPolygon(Brushes.White,new[]{new Point(136,428),new Point(147,428),new Point(141,437)});
            if(_brandIcon!=null)g.DrawImage(_brandIcon,25,32,42,42);
            using(var title=new Font("Segoe UI",34,FontStyle.Bold,GraphicsUnit.Pixel))
            using(var sub=new Font("Consolas",13,FontStyle.Regular,GraphicsUnit.Pixel)){
                g.DrawString("openClick",title,Brushes.White,68,29);
                g.DrawString("PREMIERE PRO   /   v"+Program.AppVersion,sub,Brushes.PaleTurquoise,26,87);
            }
            g.ResetClip();
            using(var edge=new Pen(BorderDim)){
                g.DrawRectangle(edge,0,0,Width-1,Height-1);
                g.DrawLine(edge,320,158,726,158);
                g.DrawLine(edge,320,236,726,236);
            }
        }


        private void SetProgress(int val)
        {
            _progressBar.Value = val;
            _pctLabel.Text = val.ToString() + "%";
        }

        private bool EnsurePremiereClosed()
        {
            while (Program.IsPremiereRunning())
            {
                DialogResult res = MessageBox.Show(
                    this,
                    "Adobe Premiere Pro is currently running.\nPlease close Premiere Pro first so files are not locked, then click Retry.",
                    "openClick Installer",
                    MessageBoxButtons.RetryCancel,
                    MessageBoxIcon.Warning
                );
                if (res != DialogResult.Retry) return false;
            }
            return true;
        }

        private void OnInstallClick(object sender, EventArgs e)
        {
            if (!EnsurePremiereClosed()) return;
            _installButton.Enabled = false;
            _uninstallButton.Enabled = false;
            SetProgress(35);
            _statusLabel.ForeColor = NeonCyan;
            _statusLabel.Text = "Installing openClick…";
            Refresh();

            try
            {
                Program.DoInstall();
                SetProgress(100);
                _statusLabel.ForeColor = NeonGreen;
                _statusLabel.Text = "Installed. Open Premiere Pro and choose Window → Extensions → openClick.";
                _heading.Text = "Installation complete"; _installButton.Text = "Update";
                _stateValueLabel.Text = "Installed";
                _stateValueLabel.ForeColor = NeonGreen;
                _uninstallButton.Enabled = true;
            }
            catch (Exception ex)
            {
                SetProgress(0);
                _statusLabel.ForeColor = NeonMagenta;
                _statusLabel.Text = "Error — " + ex.Message;
            }
            finally
            {
                _installButton.Enabled = true; _uninstallButton.Enabled = Directory.Exists(Program.GetInstallPath());
            }
        }

        private void OnUninstallClick(object sender, EventArgs e)
        {
            if (!EnsurePremiereClosed()) return;
            _installButton.Enabled = false;
            _uninstallButton.Enabled = false;
            SetProgress(45);
            _statusLabel.ForeColor = NeonMagenta;
            _statusLabel.Text = "Removing openClick…";
            Refresh();

            try
            {
                Program.DoUninstall();
                SetProgress(100);
                _statusLabel.ForeColor = NeonGreen;
                _statusLabel.Text = "openClick has been removed.";
                _heading.Text = "Extension removed"; _installButton.Text = "Install";
                _stateValueLabel.Text = "Not installed";
                _stateValueLabel.ForeColor = NeonCyan;
            }
            catch (Exception ex)
            {
                SetProgress(0);
                _statusLabel.ForeColor = NeonMagenta;
                _statusLabel.Text = "Error — " + ex.Message;
                _uninstallButton.Enabled = true;
            }
            finally
            {
                _installButton.Enabled = true; _uninstallButton.Enabled = Directory.Exists(Program.GetInstallPath());
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                if (_statusTimer != null) _statusTimer.Dispose();
                if (_brandIcon != null) _brandIcon.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
