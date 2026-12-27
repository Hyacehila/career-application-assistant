param([int]$ExpectedBrowser, [int]$DesktopApp, [switch]$Watch)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class TestForeground {
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] static extern IntPtr GetThreadDesktop(uint thread);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern bool GetUserObjectInformation(IntPtr desktop,int index,out int value,uint size,out uint needed);
    public static bool ReceivesInput() {
        int active;
        uint length;
        return GetUserObjectInformation(GetThreadDesktop(GetCurrentThreadId()),6,out active,4,out length) && active!=0;
    }
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out int id);
    public static int ActiveOwner() {
        int id;
        GetWindowThreadProcessId(GetForegroundWindow(),out id);
        return id;
    }
}
'@
$owner = [TestForeground]::ActiveOwner()
if(!$ExpectedBrowser) {
    [ordered]@{ ReceivesInput=[TestForeground]::ReceivesInput(); HasForeground=$owner -gt 0 } | ConvertTo-Json -Compress
    exit 0
}
function Get-WindowOwnership {
    if(![TestForeground]::ReceivesInput()){return 5}
    $owner=[TestForeground]::ActiveOwner()
    if($owner -eq $ExpectedBrowser){return 0}
    if($owner -eq 0){return 2}
    if($owner -eq $DesktopApp){return 3}
    if($owner -eq $PID){return 4}
    return 1
}
if(!$Watch){exit (Get-WindowOwnership)}
while($null -ne ($operation=[Console]::ReadLine())){
    if($operation -eq 'check'){
        [Console]::WriteLine([int](Get-WindowOwnership))
    }elseif($operation -eq 'sample'){
        # Only the isolated test Chrome's window. Never output a window title.
        $title=(Get-Process -Id $ExpectedBrowser).MainWindowTitle
        if($title -match '^CareerDesk-check-([01])\b'){
            [Console]::WriteLine([int]$Matches[1])
        }else{
            [Console]::WriteLine(-1)
        }
    }else{break}
}
