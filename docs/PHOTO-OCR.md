# Kliensoldali fényképfeldolgozás és közvetlen R2-feltöltés

Az új fényképek dekódolása, EXIF-forgatása, OCR-felismerése, elmosása és mindhárom nyilvános méret kódolása a böngésző külön workerében történik. Az API nem kap képfájlt, nem végez OCR-t és nem készít képméreteket. A régi képek privát ujjlenyomat-visszatöltése külön, korlátozott szerveroldali dekódoló marad; ez nem tesz közzé új képet.

## Sorrend

1. A felhasználó kiválasztja a képeket. A kliens az eredetit csak helyben tartja, a leghosszabb oldalt legfeljebb1920 képpontra méretezi (maximum3,6864MP).
2. A privát v1 ujjlenyomat az eredeti, helyesen orientált jelenetből készül. A Tesseract.js angol gyors LSTM-modellje egy külön kontrasztkiemelt munkaképen keres szöveget. A Gray8-pixelek veszteségmentes, bináris PGM-ként kerülnek a Leptonicába, köztes RGBA-felület, új canvas és PNG/WebP-tömörítés nélkül. A modell betöltése már a forrás dekódolásával párhuzamosan indul. A magyar és nemzetközi telefonszámok, illetve emailcímek régióit a kliens erősen elmossa; nevet nem keres.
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

Egyetlen OCR-worker maradhat életben a következő kiválasztásig, legfeljebb30másodperc üresjárattal. Útvonal-/fiókváltás, megszakítás és végső feltöltés lezárása felszabadítja. Csak a nyilvános OCR/kódoló vendor állományok engedélyezik az újraellenőrzött HTTP-gyorsítótárat (public,max-age=0,must-revalidate); az alkalmazás és a privát/API útvonalak no-store szabálya megmarad.

## Egyszeri R2 CORS-beállítás DEV-ben

A Cloudflare felületen: **Storage & databases → R2 object storage → lakaspiac-images-dev → Settings → CORS policy → Add/Edit**. A [kész JSON](../scripts/gcp/r2-direct-upload-cors.json) tartalmát add hozzá. Ha már van más célra CORS-szabály, őrizd meg, és az új objektumot add a meglévő tömbhöz. Ez csak a megadott DEV Hosting eredetet engedi; nincs általános * eredet, alkalmazástoken vagy új publikus írási jogosultság. A PUT továbbra is érvényes aláírást igényel. Más telepítési eredethez külön, pontos eredetű szabály szükséges.

Ellenőrzés: az S3-végpont felé a Hosting Origin, Access-Control-Request-Method:PUT és Access-Control-Request-Headers:content-type,if-none-match,x-amz-checksum-sha256 OPTIONS-kérésnek200/204 választ és a megfelelő Access-Control-Allow-Origin fejlécet kell adnia. A fejlesztés alatti olvasási próba403 választ és „CORS not configured for this bucket” üzenetet adott; a repository módosítása önmagában nem állítja át a külső bucketet. R2- vagy Cloudflare-kezelési titok nem kerül a frontendbe.

## Függőségek és ellenőrzés

- Tesseract.js7.0.0 és Tesseract.js-core7.0.0; külső WASM-fájl, futáskor választott SIMD, angol tessdata_fast4.1.0 modell. Az első használatkor töltődnek le, nem a főoldal indulásakor. Az OCR/model körülbelül8MB tömörítetlen szállítási állomány; a böngésző egyetlen megfelelő SIMD-változatot kér le.
- @jsquash/webp2.1.0 csak natív WebP-kódolás hiányában, js-sha2560.11.1 az eredeti fájl darabonkénti hash-elésére. A pontos méretek, eredetek és SHA256-értékek a vendor könyvtárak provenance.json fájljaiban szerepelnek. Licencjegyzék: dist/THIRD-PARTY-NOTICES.txt és a szállított vendor licencek.
- tests/property-photo-processing-core.test.mjs: magyar/nemzetközi telefonszámok, OCR-szétdarabolt emailcímek, téves számfelismerések elkerülése, átlátszó/halvány szöveg előkészítése, elmosás és privát ujjlenyomat.
- tests/property-photo-processing-browser.test.mjs: valódi Tesseract/WASM, valódi kódolás és dekódolás, minden képméret elmosása, megmaradó hétköznapi szöveg, SHA256, megszakítás/újrapróbálás, átlátszó forrás, WebP/WASM tartalék kódoló. Hiányzó függőség esetén nem marad ki.
- tests/property-photo-browser.test.mjs: IndexedDB, szigorú közvetlen feltöltési protokoll, sorrend, díjfizetés, részleges újrapróbálás, fiók- és lapváltási védelem mobilon/tableten/asztalon.
- Backendegységtesztek és valódi MySQL-tesztek: engedélyezés, versengő helyfoglalás, fejlécek/aláírás, atomikus állapot, csere, törlés, késői írás, TEST-reset és előző séma frissítése.

A korábbi API-folyamaton végzett natív OCR-mérések nem írják le ezt az architektúrát; a hozzájuk tartozó kézi szerveres benchmarkot eltávolítottuk. A kliens sebessége és memóriája eszközfüggő. Egy fejlesztői Chromium-próbában az1000×600-as szintetikus kép hideg OCR-je és mindhárom kódolása körülbelül4,2s volt; ez nem mobilos vagy Cloud Run-költségmérés.

## Köztes formátumok összehasonlítása

A javításhoz24 valódi WASM-futtatás hasonlította össze a PNG-, közvetlen PGM-, WebP- és előzetes WebP-változatokat, három szintetikus képen:4800×3600 JPEG1920×1440-re méretezve, halvány1920×1920-as fotófelirat és átlátszó fehér felirat. PNG és PGM esetén a kitakarási téglalapok és mindhárom végső kép SHA256 értékei minden mintán azonosak voltak. A közvetlen PGM csomagolása1–20ms volt, a kiváltott RGBA-csomagolás23–76ms és PNG-kódolás9–44ms. Az OCR előtti veszteséges WebP tömörítés a nagy mintán2,99s, a négyzetes mintán3,76s meleg teljes feldolgozást adott, szemben a PNG-út1,74/1,12s értékeivel; ezért ezt nem használjuk. Az előzetes WebP nem adott következetes gyorsulást, és egy halvány felirat régióját egy pixellel módosította. Ezek fejlesztői Chromium-mérések, nem androidos sebességígéretek; a2CPU-s környezet terhelése miatt az időtartamok ingadoztak.
