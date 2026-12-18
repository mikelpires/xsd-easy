; XSD Easy - extra steps of the installer (electron-builder includes this file).
; Adds XSD Easy to the "Abrir con..." list of .xsd and .wsdl files WITHOUT changing the program that opens them by default.

!macro customInstall
  ; Program identifier with its open command
  WriteRegStr SHCTX "Software\Classes\XSDEasy.xsd" "" "Esquema XML (XSD)"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.xsd\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.xsd\shell\open" "FriendlyAppName" "XSD Easy"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.xsd\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  ; Only in the "Abrir con..." list of .xsd (the default program stays as it is)
  WriteRegStr SHCTX "Software\Classes\.xsd\OpenWithProgids" "XSDEasy.xsd" ""
  ; The same for .wsdl (services described with WSDL 1.1)
  WriteRegStr SHCTX "Software\Classes\XSDEasy.wsdl" "" "Servicio web (WSDL)"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.wsdl\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.wsdl\shell\open" "FriendlyAppName" "XSD Easy"
  WriteRegStr SHCTX "Software\Classes\XSDEasy.wsdl\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr SHCTX "Software\Classes\.wsdl\OpenWithProgids" "XSDEasy.wsdl" ""
  ; The application itself, for "Abrir con > Elegir otra aplicacion"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "XSD Easy"
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".xsd" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" ".wsdl" ""
  WriteRegStr SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegValue SHCTX "Software\Classes\.xsd\OpenWithProgids" "XSDEasy.xsd"
  DeleteRegKey SHCTX "Software\Classes\XSDEasy.xsd"
  DeleteRegValue SHCTX "Software\Classes\.wsdl\OpenWithProgids" "XSDEasy.wsdl"
  DeleteRegKey SHCTX "Software\Classes\XSDEasy.wsdl"
  DeleteRegKey SHCTX "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
