; morrow in the Open with list of markdown files. it is only offered there, the app they open in stays the
; one the person has, which a file association of tauri's own would take over
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Morrow.Markdown" "" "Markdown"
  WriteRegStr SHCTX "Software\Classes\Morrow.Markdown\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  WriteRegStr SHCTX "Software\Classes\.md\OpenWithProgids" "Morrow.Markdown" ""
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey SHCTX "Software\Classes\Morrow.Markdown"
  DeleteRegValue SHCTX "Software\Classes\.md\OpenWithProgids" "Morrow.Markdown"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
