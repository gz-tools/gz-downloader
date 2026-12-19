; La app se llamaba Urraca hasta la 0.4.0. El instalador busca la instalación anterior por el nombre,
; así que no la reconoce: sin esto quedarían dos apps instaladas y la vieja pediría actualizar siempre.
; Se quitan el programa viejo, sus accesos directos y su registro. Los datos (cola, nido, listas)
; están en otra carpeta y se conservan.
!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R0 SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Urraca" "UninstallString"
  StrCmp $R0 "" urraca_hecho
  StrCpy $R0 $R0 -1 1
  ${GetParent} $R0 $R1
  StrCmp $R1 "" urraca_hecho
  StrCmp $R1 $INSTDIR urraca_hecho
  ; Solo si de verdad es la carpeta de Urraca.
  IfFileExists "$R1\Urraca.exe" 0 urraca_registro
  ; El actualizador cierra la app vieja al lanzar este instalador: se le da un momento.
  Sleep 2000
  Delete "$SMPROGRAMS\Urraca.lnk"
  Delete "$DESKTOP\Urraca.lnk"
  RMDir /r /REBOOTOK "$R1"
  urraca_registro:
  DeleteRegKey SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Urraca"
  DeleteRegKey SHCTX "Software\urraca\Urraca"
  DeleteRegKey /ifempty SHCTX "Software\urraca"
  urraca_hecho:
!macroend
