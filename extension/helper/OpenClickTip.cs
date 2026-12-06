using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace OpenClickTip
{
    static class Program
    {
        [STAThread]
        static int Main(string[] args)
        {
            bool hideOnly = args.Length > 0 && args[0] == "--hide";

            int selfPid = Process.GetCurrentProcess().Id;
            try
            {
                foreach (Process p in Process.GetProcessesByName("openclick-tip"))
                {
                    if (p.Id != selfPid)
                    {
                        try { p.Kill(); } catch { }
                    }
                }
            }
            catch { }

            if (hideOnly) return 0;

            string text = args.Length > 0 ? string.Join(" ", args).Trim() : "";
            if (string.IsNullOrEmpty(text)) return 0;

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new TipForm(text));
            return 0;
        }
    }

    sealed class TipForm : Form
    {
        private readonly string _text;
        private readonly Font _font;
        private readonly Timer _timer;
        private const int PadX = 10;
        private const int PadY = 5;
        private const int Radius = 7;

        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

        private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
        private const uint SWP_NOACTIVATE = 0x0010;
        private const uint SWP_SHOWWINDOW = 0x0040;

        public TipForm(string text)
        {
            _text = text;
            _font = new Font("Segoe UI", 9f, FontStyle.Regular);

            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            BackColor = Color.FromArgb(38, 38, 42);
            DoubleBuffered = true;

            Size textSize;
            using (Graphics g = CreateGraphics())
            {
                g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
                SizeF measured = g.MeasureString(_text, _font, 340);
                textSize = new Size((int)Math.Ceiling(measured.Width), (int)Math.Ceiling(measured.Height));
            }

            int w = Math.Max(40, PadX * 2 + textSize.Width + 2);
            int h = Math.Max(26, PadY * 2 + textSize.Height);
            Size = new Size(w, h);

            using (GraphicsPath path = RoundedRect(new Rectangle(0, 0, w, h), Radius))
            {
                Region = new Region(path);
            }

            Point cur = Cursor.Position;
            Rectangle area = Screen.FromPoint(cur).WorkingArea;
            int x = cur.X + 14;
            int y = cur.Y + 16;
            if (x + w > area.Right - 6) x = cur.X - w - 10;
            if (y + h > area.Bottom - 6) y = cur.Y - h - 10;
            if (x < area.Left + 6) x = area.Left + 6;
            if (y < area.Top + 6) y = area.Top + 6;
            Location = new Point(x, y);

            Opacity = 0;
            _timer = new Timer { Interval = 16 };
            int tickCount = 0;
            _timer.Tick += (s, e) =>
            {
                if (Opacity < 0.98) Opacity = Math.Min(1.0, Opacity + 0.2);
                tickCount++;
                if (tickCount >= 375)
                {
                    _timer.Stop();
                    Close();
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

            using (Brush bg = new SolidBrush(Color.FromArgb(38, 38, 42)))
            {
                g.FillRectangle(bg, ClientRectangle);
            }

            using (GraphicsPath borderPath = RoundedRect(new Rectangle(0, 0, Width - 1, Height - 1), Radius))
            using (Pen borderPen = new Pen(Color.FromArgb(72, 72, 80), 1f))
            {
                g.DrawPath(borderPen, borderPath);
            }

            Rectangle textRect = new Rectangle(PadX, 0, Width - PadX * 2 + 2, Height);
            TextRenderer.DrawText(
                g,
                _text,
                _font,
                textRect,
                Color.FromArgb(244, 244, 245),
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
