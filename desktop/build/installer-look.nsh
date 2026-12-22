; The installer's window as Otea's, in place of the one-click installer's stock banner: no frame,
; centred, Otea's ground with the app's word «otea» (installer-art/, scripts/render-installer.mjs),
; the line that says what is happening as a real label, and a thin bar that only says it is still at
; work. Light or dark as Windows is set for apps. Every size from 100 to 200 %.
;
; Nothing here can stop an install. With high contrast on, or when the picture cannot be loaded, the
; stock banner stays as it is. A silent install draws nothing.
;
; The controls are made on the window's own thread (MUI's page function), so they paint while the
; install's thread unpacks; oteaDress, run by that thread right after the template shows its banner,
; puts them in the banner's place.

ManifestDPIAware true

!ifndef BUILD_UNINSTALLER
!include "LogicLib.nsh"

Var oteaPicture ; 0: the stock banner stays
Var oteaLine
Var oteaBar
Var oteaScale

!define MUI_PAGE_CUSTOMFUNCTION_SHOW oteaShow

!define OTEA_ART "${BUILD_RESOURCES_DIR}\installer-art"

!macro oteaArtFile NAME
  ${Case} "${NAME}"
    File "/oname=$PLUGINSDIR\otea-art.png" "${OTEA_ART}\${NAME}.png"
    ${Break}
!macroend

; A number of pixels at 100 %, at the size in use, into OUT.
!macro oteaPx OUT N
  IntOp ${OUT} ${N} * $oteaScale
  IntOp ${OUT} ${OUT} / 100
!macroend

Function oteaShow
  StrCpy $oteaPicture 0
  ${If} ${Silent}
    Return
  ${EndIf}
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8

  ; High contrast keeps the plain window, drawn with the person's own colours.
  System::Call '*(i 12, i 0, p 0) p .r0'
  System::Call 'user32::SystemParametersInfoW(i 0x42, i 12, p r0, i 0)'
  System::Call '*$0(i, i .r1)'
  System::Free $0
  IntOp $1 $1 & 1
  ${If} $1 != 0
    Goto done
  ${EndIf}

  !ifdef OTEA_DPI
    StrCpy $1 ${OTEA_DPI}
  !else
    System::Call 'user32::GetDC(p 0) p .r0'
    System::Call 'gdi32::GetDeviceCaps(p r0, i 88) i .r1'
    System::Call 'user32::ReleaseDC(p 0, p r0)'
  !endif
  StrCpy $oteaScale 100
  ${If} $1 >= 108
    StrCpy $oteaScale 125
  ${EndIf}
  ${If} $1 >= 132
    StrCpy $oteaScale 150
  ${EndIf}
  ${If} $1 >= 156
    StrCpy $oteaScale 175
  ${EndIf}
  ${If} $1 >= 180
    StrCpy $oteaScale 200
  ${EndIf}

  ; The bar's track and its blue, as 0x00BBGGRR.
  StrCpy $2 "light"
  StrCpy $7 0x00e3dedc
  StrCpy $8 0x00d3542d
  ; OTEA_DPI and OTEA_LIGHT (1 or 0, as the registry says it) are for a probe that draws one size
  ; and theme whatever the computer's are.
  !ifdef OTEA_LIGHT
    StrCpy $0 ${OTEA_LIGHT}
  !else
    ClearErrors
    ReadRegDWORD $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Themes\Personalize" "AppsUseLightTheme"
    ${If} ${Errors}
      StrCpy $0 1
    ${EndIf}
  !endif
  ${If} $0 = 0
    StrCpy $2 "dark"
    StrCpy $7 0x0037302d
    StrCpy $8 0x00ff9470
  ${EndIf}

  InitPluginsDir
  ClearErrors
  ${Switch} "$2-$oteaScale"
    !insertmacro oteaArtFile "light-100"
    !insertmacro oteaArtFile "light-125"
    !insertmacro oteaArtFile "light-150"
    !insertmacro oteaArtFile "light-175"
    !insertmacro oteaArtFile "light-200"
    !insertmacro oteaArtFile "dark-100"
    !insertmacro oteaArtFile "dark-125"
    !insertmacro oteaArtFile "dark-150"
    !insertmacro oteaArtFile "dark-175"
    !insertmacro oteaArtFile "dark-200"
  ${EndSwitch}

  ; The PNG as a bitmap, by GDI+: $4 stays 0 when any step fails.
  StrCpy $4 0
  System::Call '*(i 1, p 0, i 0, i 0) p .r0'
  System::Call 'gdiplus::GdiplusStartup(*p .r1, p r0, p 0) i .r3'
  System::Free $0
  ${If} $3 = 0
    System::Call 'gdiplus::GdipCreateBitmapFromFile(w "$PLUGINSDIR\otea-art.png", *p .r0) i .r3'
    ${If} $3 = 0
      System::Call 'gdiplus::GdipCreateHBITMAPFromBitmap(p r0, *p .r4, i 0xff000000) i .r3'
      System::Call 'gdiplus::GdipDisposeImage(p r0)'
    ${EndIf}
    System::Call 'gdiplus::GdiplusShutdown(p r1)'
  ${EndIf}
  ${If} $4 = 0
    Goto done
  ${EndIf}

  ; The picture: a static bitmap, the window's whole size (400 x 212 at 100 %).
  !insertmacro oteaPx $0 400
  !insertmacro oteaPx $1 212
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "", i 0x4400000e, i 0, i 0, i r0, i r1, p $HWNDPARENT, p 0, p 0, p 0) p .r3'
  ; Without the picture nothing below may run: oteaDress would not show a window made see-through.
  ${If} $3 = 0
    Goto done
  ${EndIf}
  SendMessage $3 0x172 0 $4
  StrCpy $oteaPicture $3

  ; The line: real text, so a screen reader says it.
  !insertmacro oteaPx $0 12
  !insertmacro oteaPx $1 130
  !insertmacro oteaPx $2 376
  !insertmacro oteaPx $3 24
  System::Call 'user32::CreateWindowExW(i 0, w "STATIC", w "$(installing)", i 0x44000001, i r0, i r1, i r2, i r3, p $HWNDPARENT, p 0, p 0, p 0) p .r4'
  StrCpy $oteaLine $4
  !insertmacro oteaPx $0 14
  IntOp $0 0 - $0
  System::Call 'gdi32::CreateFontW(i r0, i 0, i 0, i 0, i 400, i 0, i 0, i 0, i 1, i 0, i 0, i 5, i 0, w "Segoe UI") p .r1'
  SendMessage $oteaLine 0x30 $1 0
  ; SetCtlColors reads its colours as the script is compiled: each theme's own line.
  ${If} $7 = 0x0037302d
    SetCtlColors $oteaLine b0b4bc 13161c
  ${Else}
    SetCtlColors $oteaLine 4b5059 f7f8fc
  ${EndIf}

  ; The bar: a marquee without the system's theme, so it takes our colours.
  ; The control keeps one pixel of its own around the block that moves, so it is made that much
  ; larger on every side and clipped to the bar: the block then fills the bar's height.
  !insertmacro oteaPx $0 110
  !insertmacro oteaPx $1 168
  !insertmacro oteaPx $2 180
  !insertmacro oteaPx $3 3
  IntOp $0 $0 - 1
  IntOp $1 $1 - 1
  IntOp $2 $2 + 2
  IntOp $3 $3 + 2
  System::Call 'user32::CreateWindowExW(i 0, w "msctls_progress32", w "", i 0x44000009, i r0, i r1, i r2, i r3, p $HWNDPARENT, p 0, p 0, p 0) p .r4'
  StrCpy $oteaBar $4
  IntOp $5 $2 - 1
  IntOp $6 $3 - 1
  System::Call 'gdi32::CreateRectRgn(i 1, i 1, i r5, i r6) p .r0'
  System::Call 'user32::SetWindowRgn(p r4, p r0, i 0)'
  System::Call 'uxtheme::SetWindowTheme(p r4, w " ", w " ")'
  SendMessage $oteaBar 0x2001 0 $7
  SendMessage $oteaBar 0x409 0 $8

  ; Not seen until oteaDress has put it together: the stock banner never shows first.
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r0'
  IntOp $0 $0 | 0x80000
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
  System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i 0, i 2)'

done:
  ClearErrors
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd

Function oteaDress
  ${If} ${Silent}
  ${OrIf} $oteaPicture = 0
    Return
  ${EndIf}
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5

  ; Everything the window had (the banner among it) goes out of sight, and ours comes in.
  System::Call 'user32::GetWindow(p $HWNDPARENT, i 5) p .r0'
  ${While} $0 <> 0
    ${If} $0 = $oteaPicture
    ${OrIf} $0 = $oteaLine
    ${OrIf} $0 = $oteaBar
      ShowWindow $0 8 ; shown, without taking the focus
    ${Else}
      ShowWindow $0 0 ; hidden
    ${EndIf}
    System::Call 'user32::GetWindow(p r0, i 2) p .r0'
  ${EndWhile}
  System::Call 'user32::SetWindowPos(p $oteaPicture, p 1, i 0, i 0, i 0, i 0, i 0x13)'

  ; No caption and no frame; still in the taskbar, under its own name.
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -16, i 0x92020000)'
  System::Call 'user32::GetWindowLongW(p $HWNDPARENT, i -20) i .r0'
  IntOp $0 $0 & 0xfffffcfe
  IntOp $0 $0 | 0x40000
  System::Call 'user32::SetWindowLongW(p $HWNDPARENT, i -20, i r0)'
  !insertmacro oteaPx $2 400
  !insertmacro oteaPx $3 212
  System::Call '*(i 0, i 0, i 0, i 0) p .r0'
  System::Call 'user32::SystemParametersInfoW(i 0x30, i 0, p r0, i 0)'
  System::Call '*$0(i .r1, i .r4, i .r5, i .s)'
  System::Free $0
  Pop $0
  IntOp $1 $1 + $5
  IntOp $1 $1 - $2
  IntOp $1 $1 / 2
  IntOp $4 $4 + $0
  IntOp $4 $4 - $3
  IntOp $4 $4 / 2
  System::Call 'user32::SetWindowPos(p $HWNDPARENT, p 0, i r1, i r4, i r2, i r3, i 0x34)'
  System::Call '*(i 2) p .r0'
  System::Call 'dwmapi::DwmSetWindowAttribute(p $HWNDPARENT, i 33, p r0, i 4)'
  System::Free $0
  SendMessage $oteaBar 0x40a 1 16
  System::Call 'user32::SetLayeredWindowAttributes(p $HWNDPARENT, i 0, i 255, i 2)'
  System::Call 'user32::RedrawWindow(p $HWNDPARENT, p 0, p 0, i 0x85)'

  ClearErrors
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
FunctionEnd
!endif
