; Puts the app's bin folder (otea.cmd for cmd and PowerShell, otea for Git Bash) on the user's PATH
; when Otea is installed, and takes it off when Otea is uninstalled, but not when an update
; replaces it. path.ps1 changes only the user's PATH, only that entry. It is packed into the
; installer and the uninstaller themselves: when the uninstaller runs, the app's files may be gone.
;
; While it writes the app's files the installer keeps a flag, "installing", in Otea's data folder
; (%APPDATA%\Otea, the app's userData), outside the install folder an update empties first. An app
; started meanwhile (from a shell that did not wait for a silent install, or by hand) waits for the
; flag to go instead of loading files only half written (src/install-wait.ts).

; The installer's own window (installer-look.nsh) takes the banner's place where the template hands
; over just after showing it: customCheckAppRunning. That macro stands in for the template's two
; lines that look for a running app, so they are repeated here, with what the template only brings in
; when the macro is not defined (src/installer-template.test.ts fails when the template changes).
!include "getProcessInfo.nsh"
Var pid
!include "${BUILD_RESOURCES_DIR}\installer-look.nsh"

; The programs that run from the install folder, ended by END, or only looked for when END is empty;
; $R0 is 0 when there was any. Never the program that runs this: the template runs the uninstaller
; from that folder when it cannot run its copy from %TEMP%. The folder is taken with its backslash,
; so a sibling's (Programs\OteaBeta) is not it (NSIS drops one put at the end of $INSTDIR, hence a
; variable of its own), and goes by the environment, so a quote in the user's name breaks nothing.
!macro oteaLeft END
  Push $0
  Push $1
  System::Call 'kernel32::GetCurrentProcessId() i .r0'
  StrCpy $1 "$INSTDIR\"
  System::Call 'kernel32::SetEnvironmentVariable(t "OTEA_ENDING", t r1)'
  nsExec::Exec `"$PowerShellPath" -NoProfile -NonInteractive -C "$$left = @(Get-CimInstance -ClassName Win32_Process | ? { $$_.Path -and $$_.Path.StartsWith($$env:OTEA_ENDING, 'OrdinalIgnoreCase') -and $$_.ProcessId -ne $0 }); ${END}; if ($$left.Count -gt 0) { exit 0 } else { exit 1 }"`
  Pop $R0
  Pop $1
  Pop $0
!macroend

; The installer gives up: its flag goes with it, or an Otea opened again within minutes would wait
; on an install that was cancelled.
!macro oteaQuit
  !ifndef BUILD_UNINSTALLER
    Delete "$APPDATA\Otea\installing"
  !endif
  Quit
!macroend

; What the template's search does, in its own words and with its questions: ask where a person ran
; the installer by hand, end, and ask again for what does not end.
!macro oteaEndRunning
  ${If} ${isUpdated}
    ; The app that started this is still quitting.
    Sleep 1000
  ${EndIf}
  !insertmacro oteaLeft ""
  ${If} $R0 == 0
    ${IfNot} ${isUpdated}
      ${If} ${Cmd} `MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "$(appRunning)" /SD IDOK IDCANCEL`
        !insertmacro oteaQuit
      ${EndIf}
    ${EndIf}
    DetailPrint "$(appClosing)"
    StrCpy $R1 0
    ${Do}
      IntOp $R1 $R1 + 1
      !insertmacro oteaLeft "$$left | % { Stop-Process -Id $$_.ProcessId -Force }"
      Sleep 1000
      !insertmacro oteaLeft ""
      ${If} $R0 != 0
        ${ExitDo}
      ${EndIf}
      ${If} $R1 >= 3
        ${If} ${Cmd} `MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDCANCEL`
          !insertmacro oteaQuit
        ${EndIf}
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend

; With PowerShell, the template's search is not used: its «.Count» misses a single process (one
; `otea wait` or `otea mcp` outlived the update), it takes a sibling folder's programs, and it ends
; the uninstaller run from the install folder. Without it the template's goes by the program's name.
!macro customCheckAppRunning
  !ifndef BUILD_UNINSTALLER
    Call oteaDress
  !endif
  !insertmacro IS_POWERSHELL_AVAILABLE
  ${If} $IsPowerShellAvailable == 0
    !insertmacro oteaEndRunning
  ${Else}
    !insertmacro _CHECK_APP_RUNNING
  ${EndIf}
!macroend

!macro oteaPath ACTION
  InitPluginsDir
  File "/oname=$PLUGINSDIR\otea-path.ps1" "${BUILD_RESOURCES_DIR}\path.ps1"
  nsExec::ExecToLog '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$PLUGINSDIR\otea-path.ps1" -Action ${ACTION} -Dir "$INSTDIR\resources\bin"'
  Pop $0
!macroend

; electron-builder names a per-user one-click install folder after the package (otea-desktop), not
; the product: only a per-machine or assisted installer uses the product name. So the default
; folder is set here to Programs\Otea. A folder an earlier install chose (the registry's
; InstallLocation) and one given with /D are kept as they are, so an update never moves the app
; and the uninstaller, the shortcuts and the PATH entry keep pointing at the same place.
!macro oteaInstallDir
  ReadRegStr $0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
  ${If} $0 == ""
  ${AndIf} $INSTDIR == "$LOCALAPPDATA\Programs\${APP_FILENAME}"
    StrCpy $INSTDIR "$LOCALAPPDATA\Programs\${PRODUCT_FILENAME}"
  ${EndIf}
!macroend

; The one line of the window an install shows when it is not silent: the person asked for the update
; (main.ts), or ran the installer themselves. The template's own words are replaced by these (NSIS
; warning 6030 is that replacement, and warnings are errors here). Otea's window and the stock banner
; it falls back to each hold one line of about 55 characters; its language is the system's, else
; English.
!macro customHeader
  ; An uninstaller run from the install folder cannot move its own file, and the template lets that
  ; one failure pass by name. It compares the path under the folder, "\Uninstall Otea.exe", with the
  ; bare file name, so the update failed. Only the uninstaller: the installer writes the file by the
  ; bare name (src/installer-template.test.ts fails when the template changes).
  !ifdef BUILD_UNINSTALLER
    !undef UNINSTALL_FILENAME
    !define UNINSTALL_FILENAME "\Uninstall ${PRODUCT_FILENAME}.exe"
  !endif
  !pragma warning push
  !pragma warning disable 6030
  LangString installing ${LANG_ENGLISH} "Installing Otea. It usually takes under a minute."
  ; The template's one Spanish is SpanishInternational, for every Spanish Windows.
  LangString installing ${LANG_SPANISHINTERNATIONAL} "Instalando Otea. Suele tardar menos de un minuto."
  !pragma warning pop
!macroend

; An app from before this window launches its «Restart and update» silently (/S), with --force-run:
; the person asked, so the install is shown all the same. One a quit installs has no --force-run and
; stays silent, as does a plain /S of a script. (NSIS takes SetSilent only in .onInit, where this
; macro runs.)
!macro customInit
  ${If} ${Silent}
  ${AndIf} ${isUpdated}
  ${AndIf} ${isForceRun}
    SetSilent normal
  ${EndIf}
  !insertmacro oteaInstallDir
  CreateDirectory "$APPDATA\Otea"
  FileOpen $0 "$APPDATA\Otea\installing" w
  FileClose $0
!macroend

; The last step of the install, after every file, the registry and the shortcuts.
!macro customInstall
  !insertmacro oteaPath add
  Delete "$APPDATA\Otea\installing"
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    !insertmacro oteaPath remove
  ${endIf}
!macroend
