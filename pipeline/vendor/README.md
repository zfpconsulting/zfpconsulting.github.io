# Knihovny třetích stran

Načítají se líně – až když je potřeba (soubor v detailu klienta, chytrý asistent). Do repozitáře jsou zkopírované z npm (min. verze).

| Soubor | Balíček | Verze | Licence | K čemu |
|---|---|---|---|---|
| pdf.min.mjs, pdf.worker.min.mjs (**legacy** build) | pdfjs-dist | 6.4.299 | Apache-2.0 | náhled PDF |
| mammoth.browser.min.js | mammoth | 1.13.0 | BSD-2-Clause | náhled Wordu (.docx) |
| read-excel-file.min.js | read-excel-file | 9.3.10 | MIT | náhled Excelu (.xlsx) |
| pdf-lib.min.js | pdf-lib | 1.17.1 | MIT | předvyplnění oficiálních PDF formulářů (záložka Formuláře) |
| fontkit.umd.min.js | @pdf-lib/fontkit | 1.1.1 | MIT | vložení písma s češtinou do vyplněného PDF |
| LiberationSans-Regular.ttf | Liberation Sans Regular (beze změn) | 2.x | SIL OFL 1.1 | písmo vyplněných polí (diakritika) |
| three-0.158/three.module.min.js, three-0.158/lines/*.js (z examples/jsm/lines, import přepsaný na relativní cestu) | three | 0.158.0 | MIT (LICENSE.three.txt) | 3D animace ve finančním plánu (slide „Auto vs. příjem“, au3d.js) |

Aktualizace: `npm i pdfjs-dist mammoth read-excel-file` a zkopírovat stejné soubory z `node_modules` (pdfjs-dist/**legacy**/build, mammoth, read-excel-file/bundle).

PDF používá záměrně *legacy* build: standardní verze 6.x potřebuje velmi novou funkci prohlížeče (`Map.getOrInsertComputed`) a na starším iPhonu / Safari by náhled PDF nefungoval.


