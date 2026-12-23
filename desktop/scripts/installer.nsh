; Draft registers draft:// links when it runs, so removing it takes that away again. An update runs the uninstaller too and keeps it.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    ReadRegStr $0 HKCU "Software\Classes\draft\shell\open\command" ""
    StrLen $1 $INSTDIR
    StrCpy $2 $0 $1 1 ; the command starts with a quote
    ${if} $2 == $INSTDIR
      DeleteRegKey HKCU "Software\Classes\draft"
    ${endIf}
  ${endIf}
!macroend
