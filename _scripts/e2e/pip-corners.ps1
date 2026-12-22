# Drags every corner of a process's picture-in-picture window with the real pointer. Run by pip-corners.mjs.
param([Parameter(Mandatory)][int]$AppPid, [int]$IdleSeconds = 5, [int]$MaxWaitSeconds = 40)

$ErrorActionPreference = 'Stop'

Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class PipWin32 {
  public delegate bool EnumProc(IntPtr hwnd, IntPtr param);
  [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] public struct Point { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct LastInput { public uint Size, Time; }

  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback, IntPtr param);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr hwnd, int index);
  [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out Point point);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(Point point);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int x, int y, uint data, IntPtr extra);

  // The picture-in-picture window is the only always-on-top one (WS_EX_TOPMOST) the check opens
  public static IntPtr FindTopmost(int pid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hwnd, param) => {
      int owner;
      GetWindowThreadProcessId(hwnd, out owner);
      if (owner == pid && IsWindowVisible(hwnd) && (GetWindowLong(hwnd, -20) & 8) != 0) { found = hwnd; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }

  public static uint IdleMilliseconds() {
    var info = new LastInput();
    info.Size = (uint)Marshal.SizeOf(info);
    GetLastInputInfo(ref info);
    return (uint)Environment.TickCount - info.Time;
  }
}
'@

[void][PipWin32]::SetProcessDPIAware()

$hwnd = [PipWin32]::FindTopmost($AppPid)
if ($hwnd -eq [IntPtr]::Zero) { 'No picture-in-picture window found'; exit 2 }

$waitUntil = (Get-Date).AddSeconds($MaxWaitSeconds)
while ([PipWin32]::IdleMilliseconds() -lt $IdleSeconds * 1000) {
  if ((Get-Date) -gt $waitUntil) { 'The machine is in use, not taking over the pointer'; exit 2 }
  Start-Sleep -Milliseconds 250
}

function Get-PipRect {
  $rect = New-Object PipWin32+Rect
  [void][PipWin32]::GetWindowRect($hwnd, [ref]$rect)
  $rect
}

$original = New-Object PipWin32+Point
[void][PipWin32]::GetCursorPos([ref]$original)
$failed = $false

try {
  foreach ($corner in 'top left', 'top right', 'bottom left', 'bottom right') {
    $right = $corner -like '*right'
    $bottom = $corner -like 'bottom*'

    # Shrink first, then grow, so it doesn't matter where on the screen the window is
    foreach ($direction in 'shrink', 'grow') {
      $before = Get-PipRect
      # Hover the video first, so the window shows its controls
      [void][PipWin32]::SetCursorPos([int](($before.Left + $before.Right) / 2), $before.Top + 60)
      Start-Sleep -Milliseconds 200

      $start = New-Object PipWin32+Point
      $start.X = if ($right) { $before.Right - 5 } else { $before.Left + 4 }
      $start.Y = if ($bottom) { $before.Bottom - 5 } else { $before.Top + 4 }
      [void][PipWin32]::SetCursorPos($start.X, $start.Y)
      Start-Sleep -Milliseconds 150
      # Never click on anything but the window under test
      if ([PipWin32]::WindowFromPoint($start) -ne $hwnd) { "$corner`: covered by another window"; exit 2 }

      $signX = if ($right) { 1 } else { -1 }
      $signY = if ($bottom) { 1 } else { -1 }
      if ($direction -eq 'shrink') { $signX = -$signX; $signY = -$signY }

      [PipWin32]::mouse_event(2, 0, 0, 0, [IntPtr]::Zero)
      try {
        Start-Sleep -Milliseconds 60
        foreach ($step in 1..8) {
          [void][PipWin32]::SetCursorPos($start.X + $signX * 10 * $step, $start.Y + $signY * 6 * $step)
          Start-Sleep -Milliseconds 15
        }
      } finally {
        [PipWin32]::mouse_event(4, 0, 0, 0, [IntPtr]::Zero)
      }
      Start-Sleep -Milliseconds 150

      $after = Get-PipRect
      $change = ($after.Right - $after.Left) - ($before.Right - $before.Left)
      $passed = if ($direction -eq 'shrink') { $change -lt -20 } else { $change -gt 20 }
      if (-not $passed) { $failed = $true }
      '{0} {1,-12} {2,-6} width {3:+#;-#;0}' -f $(if ($passed) { 'PASS' } else { 'FAIL' }), $corner, $direction, $change
    }
  }
} finally {
  [void][PipWin32]::SetCursorPos($original.X, $original.Y)
}

exit [int]$failed
