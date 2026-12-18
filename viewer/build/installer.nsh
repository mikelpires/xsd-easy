; XSD Easy Viewer - extra steps of the installer (electron-builder includes this file).
; Makes XSD Easy Viewer the program that opens .xsd and .wsdl files (double click), and adds it to "Abrir con...".
; The previous default program of each extension is remembered and put back when it is uninstalled.
; Windows 10 / 11: if the user had chosen another program with "Abrir con > Usar siempre", Windows keeps that
; choice and may ask once which program to use; XSD Easy Viewer is offered there.

!macro xevAssoc EXT PROGID DESC
  ; Program identifier with its icon and open command
  WriteRegStr SHCTX "Software\Classes\${PROGID}" "" "${DESC}"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell" "" "open"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open" "FriendlyAppName" "XSD Easy Viewer"
  WriteRegStr SHCTX "Software\Classes\${PROGID}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ; The previous default program is kept to give it back on uninstall
  ReadRegStr $0 SHCTX "Software\Classes\.${EXT}" ""
  StrCmp $0 "${PROGID}" +2 0
    WriteRegStr SHCTX "Software\XSD Easy Viewer" "prev.${EXT}" "$0"
  ; Default program of the extension, and in its "Abrir con..." list
  WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "${PROGID}"
  WriteRegStr SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}" ""
!macroend

!macro xevUnassoc EXT PROGID
  ReadRegStr $0 SHCTX "Software\Classes\.${EXT}" ""
  StrCmp $0 "${PROGID}" 0 +6
    ReadRegStr $1 SHCTX "Software\XSD Easy Viewer" "prev.${EXT}"
    StrCmp $1 "" 0 +3
      DeleteRegValue SHCTX "Software\Classes\.${EXT}" ""
      Goto +2
    WriteRegStr SHCTX "Software\Classes\.${EXT}" "" "$1"
  DeleteRegValue SHCTX "Software\Classes\.${EXT}\OpenWithProgids" "${PROGID}"
  DeleteRegKey SHCTX "Software\Classes\${PROGID}"
!macroend

!macro customInstall
  !insertmacro xevAssoc "xsd" "XSDEasyViewer.xsd" "Esquema XML (XSD)"
  !insertmacro xevAssoc "wsdl" "XSDEasyViewer.wsdl" "Servicio web (WSDL)"
  ; The application itself, for "Abrir con > Elegir otra aplicacion"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "XSD Easy Viewer"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".xsd" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".wsdl" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ; Explorer reloads the associations
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  !insertmacro xevUnassoc "xsd" "XSDEasyViewer.xsd"
  !insertmacro xevUnassoc "wsdl" "XSDEasyViewer.wsdl"
  DeleteRegKey SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  DeleteRegKey SHCTX "Software\XSD Easy Viewer"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
