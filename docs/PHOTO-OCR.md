# Kliensoldali fényképfeldolgozás és közvetlen R2-feltöltés

Az új fényképek dekódolása, EXIF-forgatása, OCR-felismerése, elmosása és mindhárom nyilvános méret kódolása a böngésző külön workerében történik. Az API nem kap képfájlt, nem végez OCR-t és nem készít képméreteket. A régi képek privát ujjlenyomat-visszatöltése külön, korlátozott szerveroldali dekódoló marad; ez nem tesz közzé új képet.

## Sorrend

1. A felhasználó kiválasztja a képeket. A kliens az eredetit csak helyben tartja, a leghosszabb oldalt legfeljebb1920 képpontra méretezi (maximum3,6864MP).
2. A privát v1 ujjlenyomat az eredeti, helyesen orientált jelenetből készül. A színtől független PP-OCRv5 mobil szövegdetektor megkeresi a feliratsorokat, majd a PP-OCRv6 kis többnyelvű felismerő visszaforgatott sorokat olvas. Mindkét modell ugyanabban a helyi WebAssembly-munkafolyamatban fut. A letöltés és inicializálás a forrás dekódolásával párhuzamosan indul. A magyar és nemzetközi telefonszámok, illetve emailcímek régióit a kliens erősen elmossa; nevet nem keres.
3. Ugyanabból az elmosott felületből készül a gallery.webp (max1920), thumb.webp (max480), preview.jpg (max1200). A felismerési kép kontrasztjavítása nem érinti a nyilvános kép színeit. A böngésző natív WebP-kódolója hiányában az alkalmazás saját eredetéről betöltött libwebp/WASM kódoló dolgozik.
4. Minden sikeresen feldolgozott kép három változata és változatlan SHA256-manifesztje azonnal IndexedDB-be kerül. Az eredeti nagy File-t nem tároljuk tovább: a helyi file mező ugyanarra a tisztított gallery Blob-ra hivatkozik, amely a változatok között is szerepel; a tárhelykeretben egyszer számoljuk. Az eredeti jelenet sourceSha256-ja és privát ujjlenyomata megmarad. Egy nehéz feldolgozó worker használható egyszerre; a már elkészült képek hálózati feltöltése folyamatosan két képes, összesen három PUT-os közös keretben átfedhető a következő feldolgozással.
5. Csak megerősített fiókkal, már elmentett hirdetés és szükség esetén aktivált fizetett képhely után kérhető engedély: POST /api/properties/{id}/photo-uploads. A backend tulajdonos- és hirdetéssorzár mellett atomikusan lefoglal egy szabad ingyenes vagy konkrét aktív fizetett helyet. A csere megtartja az eredeti hely lejáratát.
6. Az engedély öt perces, kulcshoz, MIME-hoz, mérethez és SHA256-hoz kötött R2 PUT URL-eket ad. Az aláírt If-None-Match:* megakadályozza egy meglévő objektum felülírását. A böngésző közvetlenül R2-re tölt; alkalmazás-JWT, cookie és hivatkozó nélkül. Az URL-t nem szabad naplózni.
7. A POST /api/properties/{id}/photo-uploads/{assetId}/complete az R2 HEAD-válaszaiból ellenőrzi mindhárom feltöltés méretét, MIME-ját és SHA256-át. Csak utána készül bizonylat. A végső sorrendezett fotólista-mentés kapcsolja a kész bizonylatokat a hirdetéshez.

Részleges feltöltés, elveszett válasz és újratöltött oldal után ugyanaz az azonosító és változatlan bájtmanifeszt folytatható. A már meglévő objektum412 válasza után a befejezés ellenőrzi a korábbi eredményt. Lejárt vagy törölt bizonylat nem eleveníthető fel. Törléskor és TEST-resetkor a takarítás megvárja az utolsó kiadott URL lejáratát és a késői írásokra hagyott biztonsági időt; a korábbi kérések nem írhatnak újonnan felhasznált kulcsra.

Az OCR hibázhat apró, elfordított, áttetsző vagy nehezen olvasható szövegnél. A kliensoldali feldolgozás szándékos bizalmi kompromisszum: a helyfoglalás és az aláírás a jogosultságot és az objektum azonosságát bizonyítja, a kliens tényleges OCR-futtatását nem. Nincs rejtett szerveroldali OCR-tartalékút.

## Képenkénti mentés és helyi hibák

Egy hibás fájl vagy sikertelen helyi mentés nem dobja el az előtte vagy utána sikeresen elkészült képeket. A folyamatos feldolgozás képenként ír; a sikeres rekordok újratöltés után is megmaradnak. A hibalista megnevezi a kimaradt fájlokat, a sikeres képek ettől függetlenül menthetők. Az újrapróbálás csak a hibás képeket érinti: a már kész változatok, UUID és hash értékek megmaradnak. Az átmeneti újrapróbálási készlet legfeljebb64MiB; az ezen túli hibás képet újra ki kell választani. Másik lap módosítása, fiókváltás vagy megszakítás megállítja a további írást, és nem írja felül az újabb állapotot. Fizetett képhelyhez csak a ténylegesen megőrzött képek után marad jóváhagyás.

A korábbi10/10 után jelentkező PHOTO_DRAFT_STORAGE üzenet a végső IndexedDB-mentés hibáját jelölte. Az addigi közös tranzakció miatt ilyenkor az egész új adag elveszett. Az eredeti mobilos DOMException a képernyőképből utólag nem állapítható meg. A javítás a nagy forrásfájlok felesleges tárolását, a közös adag visszagörgetését és az elvesző request-hibanevet megszünteti. A felület összecsukható Hiba részletei mezője csak megengedett hibakódot és natív hibatípus-nevet mutat; felismert szöveget, belső útvonalat vagy szolgáltatói hibaüzenetet nem. Kvóta-, adat- és megszakadt tranzakciót nem játszunk újra automatikusan; kizárólag az írás megkezdése előtti, bizonyítottan elavult kapcsolatot nyitjuk újra egyszer.

Egyszerre egy OCR-worker dolgozik. Az elkészült eredmény átadása után leáll, ha már 8 képet vagy összesen legalább 2 millió kimeneti képpontot feldolgozott. Így egy 1920 × 1920-as kép után a következő feldolgozás friss memóriával indul. A sorozat idejére a vezérlő kód a két nyilvános modellfájlra mutató Blob-hivatkozást tarthatja meg. A nagy fájlokat a következő worker is használhatja újabb letöltés nélkül. A megszakítás, a hiba, az útvonal- vagy fiókváltás, a feldolgozás végén kért felszabadítás és a 30 másodperces tétlenség a hivatkozásokat is elengedi.

A szerkesztő kis előnézetei a 480px-es thumb változatot használják a 1920px-es galéria helyett. Ez a már feltöltött, kezelt képek URL-jeire is érvényes; a galéria, feltöltés, tárolt bájtok és hash értékek nem változnak. Egy négyzetes galéria dekódolt RGBA-felülete 14,1 MiB, a bélyegképé 0,88 MiB, vagyis 16-szor kisebb. A teljes galéria kódolása közvetlenül a már tisztított canvasból történik, új teljes méretű canvasmásolat nélkül. A kisebb és fehér háttérre készített változatok külön felülete a kódolás után megszűnik.

Teljesen átlátszatlan képnél az OCR ugyanazt a forráscanvast olvassa, amelyből később a nyilvános változatok készülnek. Az átlátszóságot minden képponton ellenőrizzük; a felismerés és a folytatósor-ellenőrzés közben ez a felület változatlan marad. Így nem kell újabb teljes méretű másolatot létrehozni minden detektornézethez. Bármilyen nem teljesen fedő képpont esetén megmarad az eredeti, külön canvasra végzett háttérkitöltés, mert a háttérkitöltés és átméretezés sorrendjének felcserélése kerekítési eltérést okozna. A felismerő csak a saját munkafelületeit szabadítja fel; a kölcsönkapott forrást a feldolgozó worker kezeli.

### A 10 ingyenes és 100 fizetett képhely kezelése

A böngésző helyi adatbázisának második verziója külön tárolja a képenkénti fájlokat és a piszkozat sorrendjét, metaadatait, feltöltési bizonylatait. Egy kép hozzáadása egyetlen tranzakcióban frissíti a piszkozatot, a tárhely-elszámolást és az új fájlokat. A régi, közös rekordból a következő sikeres íráskor kerülnek külön a fájlok. A meghiúsult átállás után a régi rekord továbbra is olvasható.

A legalább 128 KiB-os új képcsomaghoz a mentés után ismét lekérjük a három Blob-hivatkozást. Ez lehetővé teszi, hogy a böngésző lemezen tárolt adatokra mutató hivatkozásokra cserélje a worker memóriában létrehozott fájljait. A változatokat egyedi azonosítók alapján ellenőrizzük, hogy egy másik lap időközbeni mentéséből ne vehessünk át másik fájlt. Ha az utólagos lekérés meghiúsul, a mentés érvényes marad az eredeti hivatkozásokkal. A tényleges memóriafelszabadítás időpontja a böngészőtől függ.

A feldolgozást jelző ablak mögött a szerkesztő csak a már elmentett új kártyákat fűzi a listához. Az előnézeteket a végén tölti be a látható sorokhoz és a körülöttük lévő 180 képpontos sávhoz. Az ezt támogató böngészőkben a távolabb került képekről lekerül az előnézet forrása. A feltöltési bizonylatok érkezésekor a kártyák a helyükön maradnak.

A helyi piszkozatok közös kerete továbbra is 256 MiB. A három előkészített változat mérete számít bele. A telefon tényleges szabad tárhelye ennél kisebb is lehet. Ha elfogy, a korábban elmentett képek megmaradnak, a kimaradtakra a felület külön figyelmeztet.

## A felismerő motor memóriahasználata

A [helyi végrehajtómotor](../dist/property-photo-runtime.js) két konkrét PaddleOCR-modellt futtat. A böngésző ugyanazzal a bemeneti felbontással, FP32 pontossággal, szótárral és felismerési küszöbökkel dolgozik, mint az ONNX Runtime Web 1.23.2 használatakor. A C-forrásban szereplő SIMD-műveleteket a WebAssembly modul tartalmazza. A numerikus egyezéshez fontos a műveletek és a részösszegek sorrendje.

A detektor és a sorfelismerő felváltva használja ugyanazt a memóriát. A WASM lineáris memóriájának fordításkor rögzített felső határa **40 MiB**. A böngésző ezen felül memóriát használ többek között a képek dekódolásához, a canvasokhoz, a JavaScript-tömbökhöz és a kódolókhoz.

- A detektor a már felszabadult területekre írja az új tömböket. Szükség esetén egymás mellé mozgatja a még használt adatokat. A háló elején négyesével dolgozza fel a 32 független csatornát. A későbbi nagyításokat közvetlenül a felhasználásuk helyén végzi el.
- A detektor befejezésekor a súlyok helyére kerül a szövegrégiókat bejáró algoritmus két munkatömbje. Utána a sorfelismerő eredeti ONNX-fájlja ugyanabba a közös memóriába olvasható be. Az ezt támogató böngészőkben ehhez egyetlen 256 KiB-os olvasópuffert használunk újra.
- A sorfelismerő három tömböt váltogat a nagy köztes eredményekhez. Az utolsó réteg az ONNX-fájl megfelelő részéből közvetlenül olvassa a súlyokat. A 18 710 lehetséges karakter összes pontszámát a helyén normalizálja és értékeli ki. A legszélesebb sornál így elmarad egy 14,3 MiB-os másolat.
- A kiolvasás szinkron. A motor hibánál is törli a saját munkaterületét és a köztes képrészletekhez használt 128 KiB-os statikus tömböt. A képek és az olvasatok a workerben maradnak.

A [detektor](../scripts/prepare-photo-detector.py) és a [felismerő rétegtábláinak](../scripts/prepare-photo-recognizer.py) újragenerálásához a két szkript tartalmazza a forrásokat, a verziókat és a parancsokat. A detektor végrehajtási tervét a böngésző SHA-256 alapján is ellenőrzi, még mielőtt a benne tárolt eltolásokat átadná a WASM-függvényeknek. A rétegek sorrendje mindkét modellnél része a végrehajtómotornak. Modellváltáskor a hozzá tartozó kódot és a referenciakimeneteket együtt kell ellenőrizni.

A [WASM-modul forrása](../scripts/photo-kernels.c) Zig 0.14.1 használatával Linuxon a tároló gyökeréből újrafordítható.

```sh
zig cc -target wasm32-freestanding -O3 -msimd128 -ffp-contract=off -fno-builtin -nostdlib \
  -Wl,--no-entry -Wl,--export=__heap_base -Wl,--max-memory=41943040 -Wl,--strip-all \
  scripts/photo-kernels.c -o /tmp/photo-kernels.wasm
cmp /tmp/photo-kernels.wasm dist/vendor/photo-scene-ocr/kernels.wasm
```

A telepítés a rögzített és ellenőrzőösszeggel védett állományokat használja. A böngészőben és a telepítéshez nincs szükség Pythonra vagy Zigre.

Az elmosás egyetlen sor vagy oszlop adatait menti el a helyben végzett íráshoz. A munkatömb maximuma 7,5 KiB. A korábbi két tömb egy teljes, 1920 × 1920-as terület kitakarásakor összesen 28,1 MiB-ot igényelt.

## Szövegdetektálás, kézírás és többsoros elérhetőségek

A korábbi piros/fehér színszűrős Tesseract-kiegészítést a jelenetdetektor és a kézírásra is tanított felismerő váltja fel. A felirat színe nem feltétel; a detektor a sor helyét és irányát javasolja. A közös alapvonalon lévő detektorrészleteket még az olvasás előtt geometriailag egyesítjük, majd a sorokat visszaforgatjuk. A geometria önmagában nem okoz homályosítást: az olvasatot továbbra is a telefonszám-/email-nyelvtan ellenőrzi, teljes ábécével és a közeli pénznem-/mértékegységek megtartásával. Nincs számjegy-whitelist, betűből kitalált számjegy vagy szín alapján automatikus kitakarás.

A több sorba tördelt elérhetőség csak ugyanazon felismerésből, egymás közelében lévő, hasonló méretű és igazítású sorokból állhat össze. A telefonszámot explicit nemzetközi vagy 06-os előtag, az emailt az @ és a domain szerkezete azonosítja. Árakat, dátumokat, területadatokat és egymástól távoli feliratokat nem kapcsolunk össze. A találat soronkénti téglalapokat ad, nem egy nagy, sorok közötti képrészt is eltakaró dobozt. Külön olvasatok szövegét soha nem fűzzük össze. A már kitakart területen kívüli bizonytalan szám-/emailtöredékek és erősen elforgatott szöveg legfeljebb három további, ±45°-os vagy 90°-os detektornézetet indíthatnak. Csak a legfeljebb960px-es munkanézet fordul el; a felismerő az eredeti RGB-felületből olvas, a találatokat visszatérképezzük. Minden nézet külön kapja meg a kontaktellenőrzést, és kizárólag a kész téglalapok egyesülnek. Ha egy felismert 06-os vagy +36-os előtag folytatósorát a detektor kihagyta, nézetenként legfeljebb négy ilyen előtag alatt három kis párhuzamos sorcsíkot ellenőrzünk. Csak az ugyanahhoz az előtaghoz, az összes aktuális mértékegység-környezettel együtt érvényes telefonszámot adó legjobb folytatás maradhat; az alternatív csíkok részszövege nem fűzhető össze. Ez is az eredeti RGB-képen, ugyanazzal a motorral és időkerettel fut. Üres vagy hétköznapi, nem számos szöveg miatt nem fut újabb nézet.

A nézetek egyetlen30s felismerési időkereten és4096szavas összkereten osztoznak; a külső képfeldolgozási határ120s. Az abszolút monoton időt minden natív futás előtt és után is ellenőrizzük, így egy elfoglalt WASM-szál miatt késve lefutó időzítő sem engedhet késői eredményt publikálni. A natív hívást csak a külső lap tudja futás közben megszakítani a worker megszüntetésével. A motor egy szálon fut: a detektor leghosszabb oldala960px, a sorfelismerő bemenete legfeljebb1600×48px, legfeljebb128sor, soronként256 és összesen4096szövegkarakter engedett. A több mint128soros képet nem publikáljuk részben ellenőrizve. A tenzorok és munkafelületek minden képnél felszabadulnak. Hiba vagy időtúllépés esetén a kép nem publikálható ellenőrizetlenül; a koordinátor megszünteti az egész worker/WASM memóriát. A forrás privát v1 ujjlenyomata továbbra is a homályosítás előtti jelenetből készül, és mindhárom kimenet ugyanabból a tisztított felületből származik.

Ez lényegesen szélesebb lefedettséget céloz, nem emberi pontossági garanciát. A felismerő kézírást, nagyon kis kontrasztot, szokatlan számformát vagy hiányzó előtagot továbbra is félreolvashat. A valódi hibás fotók és elérhetőségeik nem kerülnek a repositoryba; a regressziók önálló, generált mintákat használnak.

A korábban elkészült változatok és feltöltési bizonylatok bájtjait nem írjuk át. A javított feldolgozás frissen kiválasztott képre fut; egy már közzétett vagy előkészített kép cseréjéhez azt újra ki kell választani.

## Egyszeri R2 CORS-beállítás DEV-ben

A Cloudflare felületen: **Storage & databases → R2 object storage → lakaspiac-images-dev → Settings → CORS policy → Add/Edit**. A [kész JSON](../scripts/gcp/r2-direct-upload-cors.json) tartalmát add hozzá. Ha már van más célra CORS-szabály, őrizd meg, és az új objektumot add a meglévő tömbhöz. Ez csak a megadott DEV Hosting eredetet engedi; nincs általános * eredet, alkalmazástoken vagy új publikus írási jogosultság. A PUT továbbra is érvényes aláírást igényel. Más telepítési eredethez külön, pontos eredetű szabály szükséges.

Ellenőrzés: az S3-végpont felé a Hosting Origin, Access-Control-Request-Method:PUT és Access-Control-Request-Headers:content-type,if-none-match,x-amz-checksum-sha256 OPTIONS-kérésnek200/204 választ és a megfelelő Access-Control-Allow-Origin fejlécet kell adnia. A fejlesztés alatti olvasási próba403 választ és „CORS not configured for this bucket” üzenetet adott; a repository módosítása önmagában nem állítja át a külső bucketet. R2- vagy Cloudflare-kezelési titok nem kerül a frontendbe.

## Függőségek és ellenőrzés

- A két PaddlePaddle modell (PP-OCRv5 mobile detector és PP-OCRv6 small recognizer) Apache-2.0 licencű. A motor egyes számításai az ONNX Runtime 1.23.2 MLAS könyvtárából származnak (MIT). Az első fénykép feldolgozásakor a modelladatok, a detektor terve, a szótár és a WASM-modul együtt körülbelül 26,1 MB-ot tesznek ki tömörítés nélkül. A kisebb segédfájlokat a böngésző a következő worker indításakor újra ellenőrizheti.
- @jsquash/webp2.1.0 csak natív WebP-kódolás hiányában, js-sha2560.11.1 az eredeti fájl darabonkénti hash-elésére. A pontos verziók, eredetek és SHA256-értékek a vendor könyvtárak provenance.json fájljaiban szerepelnek. A Hosting csomagolása ezektől függetlenül rögzített ellenőrzőösszegeket is megkövetel. Licencjegyzék: dist/THIRD-PARTY-NOTICES.txt és a szállított vendor licencek.
- tests/property-photo-processing-core.test.mjs: magyar/nemzetközi telefonszámok, tördelt emailcímek, többsoros térbeli illesztés, téves számfelismerések elkerülése, elmosás, privát ujjlenyomat és a worker hibakezelési korlátai.
- tests/property-photo-processing-browser.test.mjs: valódi helyi WASM-motor, generált sokszínű és elforgatott kézírásos/nyomtatott minták, többsoros elérhetőségek, mindhárom képméret elmosása, megmaradó hétköznapi szöveg, SHA256, megszakítás/újrapróbálás, átlátszó forrás, WebP/WASM tartalék kódoló. A CI két külön, 58–58 képes csoportra bontja a teljes, változatlan 116-os készletet; a megszakítási/kódoló próbák az elsőben futnak. Helyben kapcsoló nélkül továbbra is az egész készlet fut. A sima eredetű tesztoldal nem tölti be az alkalmazás felületét vagy CSS-ét, ezért azok változása nem indítja el ezt a két OCR-csoportot. Hiányzó függőség esetén nem marad ki.
- tests/property-photo-browser.test.mjs: IndexedDB, szigorú közvetlen feltöltési protokoll, sorrend, díjfizetés, részleges újrapróbálás, fiók- és lapváltási védelem mobilon/tableten/asztalon.
- Backendegységtesztek és valódi MySQL-tesztek: engedélyezés, versengő helyfoglalás, fejlécek/aláírás, atomikus állapot, csere, törlés, késői írás, TEST-reset és előző séma frissítése.

## Mérések értelmezése

A régi Tesseract-/szerveres mérések nem írják le az új motor erőforrásigényét. A gyorsaság és memória eszközfüggő; az asztali Chromium-próba nem androidos sebesség- vagy memóriaígéret. A feliratok helyes megtalálását, a teljes kontaktfelirat kitakarását és a hétköznapi számok megőrzését külön mérjük. A pusztán részben letakart felirat nem számít teljes találatnak.

A végleges, generált böngészős mátrix 116 képből áll: 88 kontaktos kép mindhárom kimenetén teljes a vizsgált felirat kitakarása, 28 ár-, dátum-, méret- és hétköznapi szöveges kontrollon pedig nulla a kitakarás. A minták több színt, nyomtatott és vektoros kézírást, kontrasztokat, ±10/25/45/90°-ot, illetve elforgatott többsoros telefonokat és emailcímeket fednek le. Az eredeti 64 kontaktos mintán a korábbi változat 23 teljes és további 5 részleges kitakarást adott; az új mind a 64-et teljesen takarja. Ez rögzített próbacsoport eredménye, nem általános pontossági százalék. A bejelentett kék, kétsoros fotó friss feldolgozása mindhárom kimeneten sikeres; minden vizsgált feliratpixel lefedett, a forrás privát ujjlenyomata változatlan.

### A szerkesztő 110 képes próbája

A Linuxon futó Chromium 390 × 828 képpontos nézetében a képszerkesztőt, az IndexedDB-t és a valódi OCR-workert együtt mértük. Az öt, egyenként 1920 × 1920 képpontos generált PNG-t 22-szer ismételtük, először 10, majd 100 képet választottunk ki. Az alábbi értékek a tesztoldalt és a workert futtató folyamat addigi legnagyobb RSS-értékei. A teljes hirdetési űrlap, a hálózati feltöltés, a GPU és a többi böngészőfolyamat ezen a mérésen kívül esett.

| Elkészült képek | Korábbi szerkesztő (fd72ba00) | Képenkénti fájlmentés és szűkített előnézet |
| ---: | ---: | ---: |
| 10 | 208,7 MiB | 193,6 MiB |
| 35 | 215,5 MiB | 209,9 MiB |
| 60 | 225,0 MiB | 213,6 MiB |
| 90 | 234,4 MiB | 213,6 MiB |
| 110 | 241,7 MiB | 213,6 MiB |

A két kiválasztás során (10 és 100 kép) a korábbi szerkesztő összesen 6235 kártyát hozott létre. Az új változatban ez 240 volt. Mindkét esetben 110 kártya maradt a listában. Az új változat a sorrendet és a metaadatokat továbbra is képenként menti. A képfájlokból 6105 helyett 110 alkalommal írt három változatot tartalmazó csomagot. Az újranyitás és az utolsó két kép felcserélése után mind a 330 változat SHA-256 értéke egyezett a hozzá tartozó mentett értékkel. A fizetendő összeg 100 kredit maradt.

Külön ellenőriztük a nagy fájlok hivatkozásainak cseréjét normál, lemezre mentő Chromium-profillal. Ez a próba az előkészítés helyett képenként 2 MiB szintetikus fájladatot adott át a szerkesztőnek három Blobként, összesen 220 MiB-ot. Az egyes átadások előtt a mérőprogram 740 ms-ot várt. A cél a fájltárolás elkülönített vizsgálata volt, a képtartalom dekódolását és az OCR-t ez a próba nem mérte. A képenkénti mentés mindkét változatban működött. A mentés után lekért új hivatkozásokkal a Chromium **főfolyamatának** csúcsa 362,7-ről 227,9 MiB-ra, a hozzáadás befejezését követő második másodpercben mért RSS pedig 361,7-ről 160,7 MiB-ra csökkent. A két mérés eltérő folyamatokat és terheléseket vizsgál. Az értékeket nem lehet összeadni. A böngésző szemétgyűjtésének üteme, a privát böngészés és az eszköz is befolyásolja az eredményt.

A megszakított feltöltés külön próbáján a szimulált fogadó az 59. képnél hibát adott. A szerkesztő újranyitása után az első 58 képet kihagyta a kliens. A 110 kép a kiválasztott sorrendben maradt, a 330 változat mindegyikét egyszer vette át a fogadó.

### A forrásfájl olvasása és a memória növekedése

A worker korábban először végigolvasta a fájlt a SHA-256 kiszámításához, majd minden fejlécmezőhöz külön `Blob.slice().arrayBuffer()` hívást indított. A sok apró adatblokkot tartalmazó PNG-knél ez képenként több száz ideiglenes objektummal és aszinkron olvasással járt. A worker most a legfeljebb 1 MiB-os blokkokból olvassa ki a fejléc mezőit is. Ha egy mező átlóg a blokkhatáron, külön csak a mezőt olvassa be. Az ellenőrzőösszegbe minden bájt pontosan egyszer kerül, a JPEG fejlécét követő képadatok is. A kizárólag méretet és tájolást vizsgáló hívás továbbra is átugorhatja a nagy metaadatokat.

A kontroll a `65f6de7d` változat. Az alább felsorolt öt 1920 × 1920-as PNG hétszeri feldolgozásakor a fejléc és a forráshash összesen **13 055 helyett 70** fájlolvasást igényelt. A böngésző saját képdekódolása ezen felül történik. A formátum, az animáció, a fájlhatárok és az EXIF-tájolás ellenőrzése megmaradt.

| Linux Chromium 154, 35 kép | Eredeti | Közös olvasás |
| --- | ---: | ---: |
| Legnagyobb RSS OCR nélkül | 141,9 MiB | 132,2 MiB |
| Az első és az utolsó öt kép átlagos csúcsa OCR nélkül | 127,1 → 140,2 MiB | 125,3 → 131,7 MiB |
| Legnagyobb RSS OCR-rel | 193,1 MiB | 181,6 MiB |
| Az első és az utolsó öt kép átlagos csúcsa OCR-rel | 175,7 → 188,1 MiB | 173,6 → 177,2 MiB |
| RSS egy másodperccel a sorozat után OCR-rel | 95,9 MiB | 85,0 MiB |

Minden sorozat külön böngészőben futott. A tesztoldal renderelőfolyamatának RSS-ét és a képenként újraindított Linux `VmHWM` számlálót figyeltük. Az OCR nélküli kísérletben a mérőprogram a korábban felismert téglalapokat adta át az elmosásnak. Így a kódolók minden futásban ugyanazokat a képpontokat kapták. A 35 forráshash, az ujjlenyomatok, az elmosott területek és mind a 105 kimeneti fájl SHA-256 értéke egyezett. A felhasználói alkalmazásban az OCR kötelező.

Külön kontrollban a fejlécből kapott adatok helyettesítése az előre ismert méretekkel 132,1 MiB-os csúcsot adott OCR nélkül. A megmaradó növekedés egy része a böngészőben képpontok feldolgozása nélkül is előállt. Pusztán a 35 worker indítása és leállítása mellett az első öt és az utolsó öt feladat átlagos csúcsa 60,0-ról 64,3 MiB-ra nőtt. A mérésből nem határozható meg minden megmaradt bájt tulajdonosa. A javulás mértéke függ a fájlok belső szerkezetétől, különösen a PNG adatblokkjainak számától.

### A két modellre szabott WASM-motor mérése

A kiinduló verzió a `17c44d36` volt. Azonos, 1920 × 1920 pixeles PNG-ket dolgoztunk fel egy minimális tesztoldalon, Linuxon, Chromiumban. A hosszú méréshez az öt különböző képet hétszer egymás után választottuk ki. A minták neve `hue-blue-drawn`, `hue-white-print`, `slope-45-drawn`, `layout-two-phone-print` és `email-90`. A képek generálását külön, a mérés előtt leállított böngésző végezte. A mérés során nem kényszerítettünk ki szemétgyűjtést.

| Mért adat | Korábbi motor | Új motor |
| --- | ---: | ---: |
| Memóriacsúcs egy kép után | 298,7 MiB | 168,0 MiB |
| Memóriacsúcs öt kép után | 314,9 MiB | 183,6 MiB |
| Memóriacsúcs 35 kép után | 349,9 MiB | 194,2 MiB |
| 35 kép feldolgozási ideje | 108,8 s | 107,7 s |
| 35 kép CPU-ideje | 121,2 s | 116,1 s |
| RSS egy másodperccel a felszabadítás után | 101,2 MiB | 96,5 MiB |

A táblázat ugyanazon hosszú futás első egy, öt és mind a 35 képéhez tartozó csúcsokat mutatja. A böngésző fejlesztői protokolljával azonosítottuk az oldalhoz tartozó renderelőfolyamatot. A csúcs a Linux által ennél a folyamatnál jelentett legnagyobb `VmHWM`. Az idő a tényleges feldolgozási hívások összege, a CPU-idő a folyamat összes szálára vonatkozik. A hardver terhelése és a böngésző memória-visszaadása futásonként változhat.

A mérésben az üres tesztoldal, a worker, a dekódolás, az ujjlenyomat, az OCR, a kitakarás, a három változat elkészítése és az ellenőrzőösszegek szerepelnek. Kívül esik rajta a teljes szerkesztő, az IndexedDB, a feltöltés, a böngésző többi folyamata és a GPU. A 200 MiB alatti érték ezen a teszten mért eredmény. A telefonok memóriahasználata eltérhet.

Külön, frissen indított ötképes próbán a csúcs 182,3 MiB volt, a feldolgozás 18,0 másodpercig tartott. Az utolsó, 128 KiB-os átmeneti tömböt is törlő módosítás előtti hosszú próbán 192,3 MiB és 119,3 másodperc volt az eredmény. A két időből nem következtetünk tartós gyorsulásra.

A sorozatban egyetlen feldolgozó dolgozott egyszerre. Az új változat minden teljes méretű kép után felszabadította a workert. A két nagy súlyfájlt összesen egyszer-egyszer kérte le. Mind a 35 ujjlenyomat és 105 kimenet egyezett. A két korábban jelentett fényképen a szöveg, a pontszámok, a régiók és a kész képfájlok is egyeztek.

Külön ellenőrzésben a 20 próbabemenet 22 496 432 darab FP32 kimeneti értéke bitre egyezett a korábbi motoréval. A tesztkészletben teljes referenciakimenetek SHA-256 lenyomata is szerepel. A memóriafoglalási tervet mind a 900 támogatott detektorméretre ellenőriztük a numerikus számítások kihagyásával. A legnagyobb WASM-memória ekkor 36,375 MiB volt.

### Korábbi mérés az általános futtatómotor közvetlen használatáról

A kontroll a `5aa59940` változat, amely már újrahasználta a forráscanvast. Az összehasonlításhoz mindkét változat két külön, frissen indított Linux Chromium 154 folyamatban futott, kontroll → módosított → módosított → kontroll sorrendben. A teszt minden alkalommal ugyanazt az öt 1920 × 1920-as PNG-t dolgozta fel egymás után (`hue-blue-drawn`, `hue-white-print`, `slope-45-drawn`, `layout-two-phone-print`, `email-90`). A képeket előállító böngésző már leállt. Nem futott másik OCR és nem volt kényszerített szemétgyűjtés.

| Mért adat | Kontroll | Átalakított motor |
| --- | --- | --- |
| Induló renderer RSS | 55,9 MiB | 55,9–56,0 MiB |
| Memóriacsúcs az első kép végéig | 374,8–375,6 MiB | 295,9–298,5 MiB |
| Memóriacsúcs az öt kép alatt | 397,2–397,8 MiB | 315,0–315,3 MiB |
| Öt kép teljes ideje | 19,53–20,03 s | 16,94–19,30 s |
| Renderer CPU összesen | 21,09–22,51 CPU-s | 18,07–21,89 CPU-s |
| RSS egy másodperccel a worker leállása után | 89,1–91,4 MiB | 88,5–90,1 MiB |

A Linux `/proc/<pid>/status` fájljában a `VmHWM` a teljes tesztoldalt és a workert futtató renderer folyamat csúcsát mutatja. A mért idő a dekódolást, az ujjlenyomatot, az OCR-t, az elmosást, a három kódolást és a hash-ek előállítását tartalmazza. A teszt minden képnél külön ellenőrzi a kimeneteket. Az alkalmazás többi felülete, az IndexedDB, a feltöltés és a böngésző más folyamatai kívül esnek ezen a mérésen. A két mérés átlagában 82,35 MiB (20,7%) a csökkenés. A hidegindítás ideje erősen szórt, két mérésből nem következtethetünk tartós gyorsulásra. A 315 MiB továbbra is jelentős, gyengébb telefonon külön teszt szükséges.

Mind az öt ujjlenyomat és mind a 15 képkimenet bájtra egyezett a kontrollal. A detektor teljes valószínűségi térképe kilenc különböző méretű tesztbemeneten volt bájtra azonos. A két korábban hibás valódi fotón az olvasatok, a kitakarások helye és a hat kimenet is megegyezett, minden vizsgált feliratpixel takarásban maradt.

### Korábbi mérés a forráscanvas újrahasználatáról

A veszteségmentes memóriamódosítás párosított mérése öt azonos, 1920×1920-as szintetikus PNG-vel készült. A kontroll a `b1cf7f13` változat teljes forrása és eredeti modelljei; a módosított oldal kizárólag az átlátszatlan forráscanvas újrafelhasználását adja hozzá. Mindkét oldal két külön friss Chromium-folyamatot kapott, kontroll → módosított → módosított → kontroll sorrendben, egyidejű OCR és kikényszerített szemétgyűjtés nélkül. A képgeneráló böngésző nem futott a mérés közben.

| Mért adat | Kontroll | Forráscanvas újrafelhasználása |
| --- | --- | --- |
| Renderer RSS induláskor | 55,7–55,9 MiB | 55,8–56,0 MiB |
| Renderer kernel-memóriacsúcs | 429,3–430,3 MiB | 398,3–399,1 MiB |
| Teljes öt képes idő | 14,00–15,04 s | 14,52–15,01 s |
| Renderer CPU összesen | 15,21–16,81 CPU-s | 16,35–16,46 CPU-s |
| RSS felszabadítás után, 1 s üresjárattal | 90,1–91,3 MiB | 90,4–91,5 MiB |

A mért csúcs körülbelül 31,1 MiB-bal, 7,2%-kal alacsonyabb; az időtartományok átfednek, ezért gyorsulás nem igazolt. Az elhagyott egyetlen 1920²-es RGBA-felület logikai mérete 14,1 MiB; a rendererben megfigyelt RSS-különbség nem ebből kiszámított vagy általánosan garantált érték. Mind a négy futásban azonosak az eredeti forráshash-ek, ujjlenyomatok és mindhárom képkimenet bájtellenőrző összegei. További 96 detektor-/sorkép pixelpontos összevetése ellenőrzi az átlátszó, részben fedő és rejtett RGB-t tartalmazó eseteket is. A 146 core/worker próba a kölcsönkapott és saját felületek sikeres és hibás felszabadítását is lefedi.

A mérés dekódolást, ujjlenyomatot, OCR-t, elmosást, három kódolást és hash-ellenőrzést tartalmaz; hálózati képfeltöltést és IndexedDB-mentést nem. Egyszerre egy worker futott, az ötödik maximális kép után a pixelkeret leállította. A főszál 16 ms-os ütemezőjének legnagyobb megfigyelt rése a módosított oldalon 60–112 ms volt. Ez headless Linux-, nem mobilos vagy valódi fotós átlagmérés, és nem az alkalmazás minden böngészőfolyamatának összeadott memóriaigénye. Ezt a körülbelül 400 MiB-os változatot használtuk a motor átalakításának kontrolljaként.

A modell munkaterületét egy kisebb JavaScript-kimenet sem feltétlenül csökkenti. Az ugyanazokat a súlyokat és pontosan egyező karaktereket/pontszámokat megtartó kompakt CTC-kimeneti próba 425,6 → 424,5 MiB-ot mért, érdemi memória- vagy időnyereség nélkül, ezért nem került az alkalmazásba. A felismerési felbontás, modellek, küszöbök és a nyilvános képek minősége változatlan maradt.
