; Skypaw NSIS installer hooks (tauri.conf.json > bundle.windows.nsis.installerHooks).
;
; Tauri includes this file at the top of its installer.nsi template and inserts the
; macros inside its Install and Uninstall sections. LogicLib, FileFunc, ${StrLoc},
; ${StrCase}, $INSTDIR, ${MAINBINARYNAME}, ${MANUPRODUCTKEY}, $PassiveMode,
; $UpdateMode and $DeleteAppDataCheckboxState come from that template.
;
; Why these hooks exist: Tauri names the install folder, the Apps entry, the Start
; menu shortcut and its own Run value after productName. The app was called ATMOS
; before the rename to Skypaw (the identifier com.atmos.desktop did not change), so a
; Skypaw install went next to an old ATMOS one (%LOCALAPPDATA%\ATMOS and
; %LOCALAPPDATA%\Skypaw, two Apps entries) and both could run, the old one started
; by its "Start with Windows" entry.
;
; User data is not touched. Settings live under the identifier
; (%LOCALAPPDATA%\com.atmos.desktop, the WebView2 profile), which both names share.
; The old uninstaller runs silently, and in silent mode it never deletes app data
; (its "delete app data" box is only on its own page).

!define SKYPAW_OLD_NAME "ATMOS"
!define SKYPAW_OLD_UNINSTKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\ATMOS"
!define SKYPAW_OLD_MANUKEY "Software\ATMOS"
!define SKYPAW_OLD_MANUPRODUCTKEY "Software\ATMOS\ATMOS"
!define SKYPAW_UNINSTROOT "Software\Microsoft\Windows\CurrentVersion\Uninstall"
!define SKYPAW_RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
; The Run value the app writes (src-tauri/src/autostart.rs RUN_VALUE), kept from ATMOS.
!define SKYPAW_RUNVALUE "ATMOS"
; Set by the uninstaller when it removed this install's Run value; the next install
; turns "Start with Windows" back on (upgrades through "uninstall before installing").
!define SKYPAW_RESTORE_AUTOSTART "RestoreAutostart"

Var SkypawOldUninst
Var SkypawOldDir
Var SkypawOldRun
Var SkypawRun
Var SkypawRunExe
Var SkypawPos
Var SkypawCode
Var SkypawIdx
Var SkypawKey

; out = the program a command line starts: the quoted first token, or the whole
; string when it is unquoted. Installer only (${StrLoc}).
!macro SkypawCommandTarget out cmd
  StrCpy ${out} ${cmd} 1
  ${If} ${out} == '"'
    StrCpy ${out} ${cmd} "" 1
    ${StrLoc} $SkypawPos ${out} '"' ">"
    ${If} $SkypawPos != ""
      StrCpy ${out} ${out} $SkypawPos
    ${EndIf}
  ${Else}
    StrCpy ${out} ${cmd}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  StrCpy $SkypawOldRun ""

  ; ── 1. An old per-user ATMOS install (NSIS): uninstall it silently ──────────
  ReadRegStr $SkypawOldUninst HKCU "${SKYPAW_OLD_UNINSTKEY}" "UninstallString"
  ${If} $SkypawOldUninst != ""
    ; Its uninstaller deletes the "ATMOS" Run value; remember it for POSTINSTALL.
    ReadRegStr $SkypawOldRun HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}"

    ; Where it is installed: the installer's own record (as Tauri reads it), else
    ; the folder of its uninstaller.
    ReadRegStr $SkypawOldDir HKCU "${SKYPAW_OLD_MANUPRODUCTKEY}" ""
    ${If} $SkypawOldDir == ""
      !insertmacro SkypawCommandTarget $SkypawRunExe $SkypawOldUninst
      ${GetParent} $SkypawRunExe $SkypawOldDir
    ${EndIf}

    ${If} $SkypawOldDir != ""
      ${If} ${FileExists} "$SkypawOldDir\uninstall.exe"
        DetailPrint "Removing the old ATMOS install in $SkypawOldDir (settings are kept)"
        ; /S: silent, closes a running ATMOS and keeps app data. _?=: run in place.
        ClearErrors
        ExecWait '"$SkypawOldDir\uninstall.exe" /S _?=$SkypawOldDir' $SkypawCode
        ${IfThen} ${Errors} ${|} StrCpy $SkypawCode 2 ${|}
        ${If} $SkypawCode = 0
          ; Run in place, it cannot delete itself or its folder.
          Delete "$SkypawOldDir\uninstall.exe"
          RMDir "$SkypawOldDir"
          DeleteRegKey HKCU "${SKYPAW_OLD_MANUPRODUCTKEY}"
          DeleteRegKey /ifempty HKCU "${SKYPAW_OLD_MANUKEY}"
        ${Else}
          DetailPrint "The ATMOS uninstaller stopped (code $SkypawCode). Remove ATMOS in Settings > Apps."
        ${EndIf}
      ${ElseIfNot} ${FileExists} "$SkypawOldDir\${MAINBINARYNAME}.exe"
        ; Its files are gone already: drop the Apps entry that was left behind.
        DetailPrint "Removing the leftover ATMOS entry from Apps"
        DeleteRegKey HKCU "${SKYPAW_OLD_UNINSTKEY}"
        DeleteRegKey HKCU "${SKYPAW_OLD_MANUPRODUCTKEY}"
        DeleteRegKey /ifempty HKCU "${SKYPAW_OLD_MANUKEY}"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ; ── 2. An old ATMOS MSI install (all users, needs admin): offer to remove it ─
  ; Same match as Tauri's own FindWixInstall: DisplayName + Publisher + msiexec.
  ; Not in silent or passive mode, where a UAC prompt would be unexpected.
  ${IfNot} ${Silent}
  ${AndIf} $PassiveMode <> 1
    StrCpy $SkypawIdx 0
    ${Do}
      EnumRegKey $SkypawKey HKLM "${SKYPAW_UNINSTROOT}" $SkypawIdx
      ${If} $SkypawKey == ""
        ${ExitDo}
      ${EndIf}
      IntOp $SkypawIdx $SkypawIdx + 1
      ReadRegStr $SkypawRun HKLM "${SKYPAW_UNINSTROOT}\$SkypawKey" "DisplayName"
      ReadRegStr $SkypawRunExe HKLM "${SKYPAW_UNINSTROOT}\$SkypawKey" "Publisher"
      ${If} "$SkypawRun$SkypawRunExe" == "${SKYPAW_OLD_NAME}${SKYPAW_OLD_NAME}"
        ReadRegStr $SkypawOldUninst HKLM "${SKYPAW_UNINSTROOT}\$SkypawKey" "UninstallString"
        ${StrCase} $SkypawRun $SkypawOldUninst "L"
        ${StrLoc} $SkypawPos $SkypawRun "msiexec" ">"
        ${If} $SkypawPos == 0
          ${If} $SkypawOldRun == ""
            ReadRegStr $SkypawOldRun HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}"
          ${EndIf}
          MessageBox MB_YESNO|MB_ICONQUESTION "An older version of this app, ATMOS, is installed for all users of this PC. Skypaw replaces it.$\n$\nUninstall ATMOS now? Your settings are kept." IDNO skypaw_keep_msi
            DetailPrint "Removing the old ATMOS (MSI) install"
            ExecWait '$SkypawOldUninst' $SkypawCode
          skypaw_keep_msi:
          ${ExitDo}
        ${EndIf}
      ${EndIf}
    ${Loop}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; ── "Start with Windows": one Run value, and it starts this install ─────────
  ReadRegStr $SkypawRun HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}"
  ReadRegDWORD $SkypawCode HKCU "${MANUPRODUCTKEY}" "${SKYPAW_RESTORE_AUTOSTART}"
  ${If} $SkypawRun == ""
    ${If} $SkypawCode = 1
      ; This install's previous version had it on and its uninstaller removed it.
      StrCpy $SkypawRun '"$INSTDIR\${MAINBINARYNAME}.exe"'
    ${Else}
      ; The old ATMOS install had it on and its uninstaller just removed it.
      StrCpy $SkypawRun $SkypawOldRun
    ${EndIf}
  ${EndIf}
  ${If} $SkypawRun != ""
    !insertmacro SkypawCommandTarget $SkypawRunExe $SkypawRun
    ; Point it here when it starts this exe, or a program that no longer exists
    ; (the old ATMOS install). A value for another copy that still exists is left.
    ${If} $SkypawRunExe == "$INSTDIR\${MAINBINARYNAME}.exe"
    ${OrIfNot} ${FileExists} "$SkypawRunExe"
      DetailPrint "Start with Windows: $INSTDIR\${MAINBINARYNAME}.exe"
      WriteRegStr HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}" '"$INSTDIR\${MAINBINARYNAME}.exe"'
    ${EndIf}
  ${EndIf}
  DeleteRegValue HKCU "${MANUPRODUCTKEY}" "${SKYPAW_RESTORE_AUTOSTART}"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; Tauri's uninstaller only removes a Run value named after productName ("Skypaw");
  ; the app's value is "ATMOS". Remove it when it starts this install, so no stale
  ; entry is left. Not on /UPDATE, like Tauri.
  ${If} $UpdateMode <> 1
    ReadRegStr $SkypawRun HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}"
    ${If} $SkypawRun == '"$INSTDIR\${MAINBINARYNAME}.exe"'
    ${OrIf} $SkypawRun == "$INSTDIR\${MAINBINARYNAME}.exe"
      DeleteRegValue HKCU "${SKYPAW_RUNKEY}" "${SKYPAW_RUNVALUE}"
      ; Kept with the settings: the next install turns it back on (an upgrade
      ; through "uninstall before installing" must not lose it).
      ${If} $DeleteAppDataCheckboxState <> 1
        WriteRegDWORD HKCU "${MANUPRODUCTKEY}" "${SKYPAW_RESTORE_AUTOSTART}" 1
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
