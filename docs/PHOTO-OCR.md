# Kliensoldali fényképfeldolgozás és közvetlen R2-feltöltés

Az új fényképek dekódolása, EXIF-forgatása, OCR-felismerése, elmosása és mindhárom nyilvános méret kódolása a böngésző külön workerében történik. Az API nem kap képfájlt, nem végez OCR-t és nem készít képméreteket. A régi képek privát ujjlenyomat-visszatöltése külön, korlátozott szerveroldali dekódoló marad; ez nem tesz közzé új képet.

## Sorrend

1. A felhasználó kiválasztja a képeket. A kliens az eredetit csak helyben tartja, a leghosszabb oldalt legfeljebb1920 képpontra méretezi (maximum3,6864MP).
2. A privát v1 ujjlenyomat az eredeti, helyesen orientált jelenetből készül. A színtől független PP-OCRv5 mobil szövegdetektor megkeresi a feliratsorokat, majd a PP-OCRv6 kis többnyelvű felismerő visszaforgatott sorokat olvas. Mindkét modell ugyanabban a helyi ONNX Runtime Web/WASM munkafolyamatban fut. A letöltés és inicializálás a forrás dekódolásával párhuzamosan indul. A magyar és nemzetközi telefonszámok, illetve emailcímek régióit a kliens erősen elmossa; nevet nem keres.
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

Egyetlen OCR-worker maradhat életben a következő kiválasztásig, legfeljebb 8 elkészült képig, 16 millió összesített kimeneti képpontig vagy 30 másodperc üresjáratig. A határ elérésekor az elkészült eredményt előbb átadjuk, majd az egész worker és ONNX/WASM motor megszűnik; a következő kép friss motorral folytatódik. Ez felszabadítja a WASM-motor korábbi képek miatt megnőtt munkamemóriáját. Útvonal-/fiókváltás, megszakítás és végső feltöltés lezárása szintén felszabadítja. Csak a nyilvános OCR/kódoló vendor állományok engedélyezik az újraellenőrzött HTTP-gyorsítótárat (public,max-age=0,must-revalidate); az alkalmazás és a privát/API útvonalak no-store szabálya megmarad.

A szerkesztő kis előnézetei a 480px-es thumb változatot használják a 1920px-es galéria helyett. Ez a már feltöltött, kezelt képek URL-jeire is érvényes; a galéria, feltöltés, tárolt bájtok és hash értékek nem változnak. Egy négyzetes galéria dekódolt RGBA-felülete 14,1 MiB, a bélyegképé 0,88 MiB, vagyis 16-szor kisebb. A teljes galéria kódolása közvetlenül a már tisztított canvasból történik, új teljes méretű canvasmásolat nélkül. A kisebb és fehér háttérre készített változatok külön felülete a kódolás után megszűnik.

Teljesen átlátszatlan képnél az OCR ugyanazt a forráscanvast olvassa, amelyből később a nyilvános változatok készülnek. Az átlátszóságot minden képponton ellenőrizzük; a felismerés és a folytatósor-ellenőrzés közben ez a felület változatlan marad. Így nem kell újabb teljes méretű másolatot létrehozni minden detektornézethez. Bármilyen nem teljesen fedő képpont esetén megmarad az eredeti, külön canvasra végzett háttérkitöltés, mert a háttérkitöltés és átméretezés sorrendjének felcserélése kerekítési eltérést okozna. A felismerő csak a saját munkafelületeit szabadítja fel; a kölcsönkapott forrást a feldolgozó worker kezeli.

## A felismerő motor memóriahasználata

A `property-photo-runtime.js` közvetlenül az ONNX Runtime Web 1.23.2 egyszálú, 32 bites WASM-felületét használja. A lefordított motor változatlan. Az általános JavaScript-réteg helyére a két modellhez igazított kód került. A bemenet normalizálása a motor saját FP32-tömbjébe ír. A felismerés után a kimenetet a helyén olvassuk, a detektor kiüríthető bemenetét pedig a szövegrégiók bejárásához hasznosítjuk újra.

A két munkamenet sorban nyílik meg, még a felismerés előtt. A modell betöltése közben a WASM-memória nem nőhet másik művelet miatt. A natív hívások után újra lekérjük a memórianézeteket, mert a motor átfoglalhatta a tárterületet. A kiolvasás szinkron, az eredmény feldolgozása után a kód törli a bemeneti és kimeneti tömböt, és felszabadítja a natív erőforrásokat. A WASM verzióváltásakor a függvényaláírásokat, az adattípusokat, a memóriakezelést és a valódi böngészős kimeneteket is ellenőrizni kell.

- A detektor két nagy memóriaigényű műveletsora négy csatornacsoporttal dolgozik. A kép teljes területe megmarad. A közös számítások előtt a csoportok eredeti sorrendben egyesülnek. A tanult súlyok, a képfelbontás és az FP32 pontosság változatlanok.
- A karakterfelismerő 130 342 bájtos indexe az eredeti ONNX-fájl megfelelő részeire hivatkozik. A böngésző a teljes eredeti fájlt egyszer tölti le, a motor a súlyokat ebből olvassa ki. Így a WASM-memóriában elkerülhető a teljes fájl további másolata.
- Az elmosás egyetlen sor vagy oszlop adatait menti el a helyben végzett íráshoz. A munkatömb maximuma 7,5 KiB. A korábbi két tömb egy teljes, 1920 × 1920-as terület kitakarásakor összesen 28,1 MiB-ot igényelt.

A [detektort előállító](../scripts/prepare-photo-detector.py) és a [felismerő indexét előállító](../scripts/prepare-photo-recognizer.py) szkriptek elején megtalálható a pontos forrás és az újragenerálás menete. A szkriptek ellenőrzik a bemeneti és kimeneti fájlok SHA256-értékét, valamint a súlyok bájtpontos visszaállíthatóságát. A telepítés a már előállított és külön ellenőrzőösszeggel rögzített fájlokat használja. A kliens és a telepítő futtatásához nincs szükség Pythonra.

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

- PP-OCRv5 mobile detector és PP-OCRv6 small recognizer: hivatalos, rögzített PaddlePaddle modellek, Apache-2.0. ONNX Runtime Web: rögzített WASM-kiadás, MIT. Csak az első fénykép feldolgozásakor töltődnek le, nem a főoldal indulásakor. A modellek, az index, a szótár és a motor tömörítetlenül összesen körülbelül 38,25 MB-ot tesznek ki. A későbbi használat a böngésző HTTP-gyorsítótárára támaszkodik.
- @jsquash/webp2.1.0 csak natív WebP-kódolás hiányában, js-sha2560.11.1 az eredeti fájl darabonkénti hash-elésére. A pontos verziók, eredetek és SHA256-értékek a vendor könyvtárak provenance.json fájljaiban szerepelnek. A Hosting csomagolása ezektől függetlenül rögzített ellenőrzőösszegeket is megkövetel. Licencjegyzék: dist/THIRD-PARTY-NOTICES.txt és a szállított vendor licencek.
- tests/property-photo-processing-core.test.mjs: magyar/nemzetközi telefonszámok, tördelt emailcímek, többsoros térbeli illesztés, téves számfelismerések elkerülése, elmosás, privát ujjlenyomat és a worker hibakezelési korlátai.
- tests/property-photo-processing-browser.test.mjs: valódi helyi ONNX/WASM, generált sokszínű és elforgatott kézírásos/nyomtatott minták, többsoros elérhetőségek, mindhárom képméret elmosása, megmaradó hétköznapi szöveg, SHA256, megszakítás/újrapróbálás, átlátszó forrás, WebP/WASM tartalék kódoló. A CI két külön, 58–58 képes csoportra bontja a teljes, változatlan 116-os készletet; a megszakítási/kódoló próbák az elsőben futnak. Helyben kapcsoló nélkül továbbra is az egész készlet fut. A sima eredetű tesztoldal nem tölti be az alkalmazás felületét vagy CSS-ét, ezért azok változása nem indítja el ezt a két OCR-csoportot. Hiányzó függőség esetén nem marad ki.
- tests/property-photo-browser.test.mjs: IndexedDB, szigorú közvetlen feltöltési protokoll, sorrend, díjfizetés, részleges újrapróbálás, fiók- és lapváltási védelem mobilon/tableten/asztalon.
- Backendegységtesztek és valódi MySQL-tesztek: engedélyezés, versengő helyfoglalás, fejlécek/aláírás, atomikus állapot, csere, törlés, késői írás, TEST-reset és előző séma frissítése.

## Mérések értelmezése

A régi Tesseract-/szerveres mérések nem írják le az új motor erőforrásigényét. A gyorsaság és memória eszközfüggő; az asztali Chromium-próba nem androidos sebesség- vagy memóriaígéret. A feliratok helyes megtalálását, a teljes kontaktfelirat kitakarását és a hétköznapi számok megőrzését külön mérjük. A pusztán részben letakart felirat nem számít teljes találatnak.

A végleges, generált böngészős mátrix 116 képből áll: 88 kontaktos kép mindhárom kimenetén teljes a vizsgált felirat kitakarása, 28 ár-, dátum-, méret- és hétköznapi szöveges kontrollon pedig nulla a kitakarás. A minták több színt, nyomtatott és vektoros kézírást, kontrasztokat, ±10/25/45/90°-ot, illetve elforgatott többsoros telefonokat és emailcímeket fednek le. Az eredeti 64 kontaktos mintán a korábbi változat 23 teljes és további 5 részleges kitakarást adott; az új mind a 64-et teljesen takarja. Ez rögzített próbacsoport eredménye, nem általános pontossági százalék. A bejelentett kék, kétsoros fotó friss feldolgozása mindhárom kimeneten sikeres; minden vizsgált feliratpixel lefedett, a forrás privát ujjlenyomata változatlan.

### A motor átalakításának mérése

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
