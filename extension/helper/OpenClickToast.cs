using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace OpenClickToast
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            string message = args.Length > 0 ? string.Join(" ", args).Trim() : "";
            if (string.IsNullOrEmpty(message)) return 0;

            // Close any previous toast instance so pills never stack.
            int selfPid = Process.GetCurrentProcess().Id;
            try
            {
                foreach (Process p in Process.GetProcessesByName("openclick-toast"))
                {
                    if (p.Id != selfPid)
                    {
                        try { p.Kill(); } catch { }
                    }
                }
            }
            catch { }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new ToastForm(message));
            return 0;
        }
    }

    sealed class ToastForm : Form
    {
        private readonly string _message;
        private readonly Font _font;
        private readonly Timer _timer;
        private const int PadX = 14;
        private const int PadY = 9;
        private const int IconSize = 15;
        private const int Gap = 8;
        private const int Radius = 10;

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_SHOWWINDOW = 0x0040;

        public ToastForm(string message)
        {
            _message = message;
            _font = new Font("Segoe UI", 9.5f, FontStyle.Regular);

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(229, 72, 77); // #e5484d
            DoubleBuffered = true;

            Size textSize;
            using (Graphics g = CreateGraphics())
            {
                g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
                SizeF measured = g.MeasureString(_message, _font, 360);
                textSize = new Size((int)Math.Ceiling(measured.Width), (int)Math.Ceiling(measured.Height));
            }

            int w = PadX + IconSize + Gap + textSize.Width + PadX;
            int h = Math.Max(34, PadY * 2 + textSize.Height);
            Size = new Size(w, h);

            using (GraphicsPath path = RoundedRect(new Rectangle(0, 0, w, h), Radius))
            {
                Region = new Region(path);
            }

            Rectangle area = Screen.FromPoint(Cursor.Position).WorkingArea;
            int x = area.Left + (area.Width - w) / 2;
            int y = area.Bottom - h - 42;
            Location = new Point(x, y);

            Click += (s, e) => Close();

            Opacity = 0;
            _timer = new Timer { Interval = 16 };
            int tickCount = 0;
            bool fadingOut = false;
            _timer.Tick += (s, e) =>
            {
                if (!fadingOut)
                {
                    if (Opacity < 0.98) Opacity = Math.Min(1.0, Opacity + 0.16);
                    tickCount++;
                    if (tickCount >= 165) fadingOut = true;
                }
                else
                {
                    Opacity = Math.Max(0.0, Opacity - 0.14);
                    if (Opacity <= 0.02)
                    {
                        _timer.Stop();
                        Close();
                    }
                }
            };
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x08000000; // WS_EX_NOACTIVATE
                cp.ExStyle |= 0x00000080; // WS_EX_TOOLWINDOW
                cp.ExStyle |= 0x00000008; // WS_EX_TOPMOST
                return cp;
            }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            SetWindowPos(Handle, HWND_TOPMOST, Left, Top, Width, Height, SWP_NOACTIVATE | SWP_SHOWWINDOW);
            _timer.Start();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

            // Background pill
            using (Brush bg = new SolidBrush(Color.FromArgb(229, 72, 77)))
            {
                g.FillRectangle(bg, ClientRectangle);
            }

            // White ! circle icon
            int iconX = PadX;
            int iconY = (Height - IconSize) / 2;
            using (Brush white = new SolidBrush(Color.White))
            {
                g.FillEllipse(white, iconX, iconY, IconSize, IconSize);
            }
            using (Brush red = new SolidBrush(Color.FromArgb(229, 72, 77)))
            {
                float cx = iconX + IconSize / 2f;
                g.FillRectangle(red, cx - 1f, iconY + 3.4f, 2f, 5.2f);
                g.FillEllipse(red, cx - 1.1f, iconY + 10.0f, 2.2f, 2.2f);
            }

            // Message text
            int textX = iconX + IconSize + Gap;
            Rectangle textRect = new Rectangle(textX, 0, Width - textX - PadX + 2, Height);
            TextRenderer.DrawText(
                g,
                _message,
                _font,
                textRect,
                Color.White,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix
            );
        }

        private static GraphicsPath RoundedRect(Rectangle bounds, int radius)
        {
            int d = radius * 2;
            GraphicsPath path = new GraphicsPath();
            path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
            path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
            path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
            path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }
    }
}
