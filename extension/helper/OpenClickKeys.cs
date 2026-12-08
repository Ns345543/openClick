using System;
using System.Runtime.InteropServices;

namespace OpenClickKeys
{
    static class Program
    {
        [DllImport("user32.dll")]
        private static extern short GetAsyncKeyState(int vKey);

        private static bool IsDown(int vk)
        {
            return (GetAsyncKeyState(vk) & 0x8000) != 0;
        }

        static int Main()
        {
            bool ctrl = IsDown(0x11) || IsDown(0xA2) || IsDown(0xA3);
            bool shift = IsDown(0x10) || IsDown(0xA0) || IsDown(0xA1);
            bool alt = IsDown(0x12) || IsDown(0xA4) || IsDown(0xA5);

            string key = "";
            for (int vk = 0x30; vk <= 0x39; vk++)
            {
                if (IsDown(vk)) { key = ((char)vk).ToString(); break; }
            }
            if (key.Length == 0)
            {
                for (int vk = 0x60; vk <= 0x69; vk++)
                {
                    if (IsDown(vk)) { key = ((char)('0' + (vk - 0x60))).ToString(); break; }
                }
            }
            if (key.Length == 0)
            {
                for (int vk = 0x41; vk <= 0x5A; vk++)
                {
                    if (IsDown(vk)) { key = ((char)vk).ToString(); break; }
                }
            }

            Console.Write("ctrl=" + (ctrl ? "1" : "0") + ";shift=" + (shift ? "1" : "0") + ";alt=" + (alt ? "1" : "0") + ";key=" + key);
            return 0;
        }
    }
}
