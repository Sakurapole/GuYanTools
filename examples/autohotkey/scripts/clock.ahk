#Requires AutoHotkey v2.0

^!+t:: {
    label := A_Args.Length ? A_Args[1] : "GuYanTools"
    ToolTip label "  " FormatTime(, "HH:mm:ss")
    SetTimer HideClock, -2000
}

HideClock() {
    ToolTip()
}
