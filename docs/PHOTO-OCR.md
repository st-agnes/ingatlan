# Fényképek helyi OCR-függőségei

A fényképfeldolgozás a Tesseract 5 C API-ját közvetlenül, az API folyamatában használja. A szükséges natív könyvtárak a `libtesseract.so.5` és a szálbeállításokhoz közvetlenül használt `libgomp.so.1`, a felismeréshez használt nyelvi adat az angol `eng.traineddata`. A Debian/Ubuntu `tesseract-ocr-eng` csomagja a `tessdata_fast` projekt egész értékű, gyors LSTM-modelljét biztosítja. Az alkalmazásnak nincs szüksége Tesseract NuGet-csomagra, OCR-parancssori programra, külön szolgáltatásra vagy fizetős API-ra.

A [backend Dockerfile](../backend/Dockerfile) a futtatóképen `--no-install-recommends` kapcsolóval a `libtesseract5`, `tesseract-ocr-eng` és `libgomp1` csomagokat kéri. A csomagkezelő ezek natív függőségeit, köztük a Leptonicát is telepíti. A kép megtartja a nem root alkalmazásfelhasználót. Az OCR nem igényel telepített betűkészletet; a tesztképek előállításához a CI és a fejlesztői konténer külön `fonts-dejavu-core` csomagot használ.

Az alapértelmezett `TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata` a modellt tartalmazó könyvtárra mutat. Más helyi modellkönyvtárhoz ezt a változót kell megadni. Az `OMP_THREAD_LIMIT=1` az egyes felismerések belső OpenMP-munkáját korlátozza; ezt a futtatókép, a fejlesztői konténer és a CI is beállítja.

A Linux-futtatókép, a fejlesztői konténer és a CI `MALLOC_MMAP_THRESHOLD_=131072` beállítást is kap. A glibc így nem emeli adaptívan a nagy blokkok közvetlen leképezésének küszöbét: a felszabadult nagy natív képpufferek külön visszaadhatók az operációs rendszernek, ahelyett hogy későbbi feltöltések között az allokátor arénáiban maradnának. Ez nem memória- vagy párhuzamossági korlát, nem csökkenti az egyszerre szükséges élő pixeleket. Több leképezés és felszabadítás CPU-többletet okozhat; az alábbi mérés ezt a beállítást is külön összehasonlítja. Közvetlen helyi indításkor a folyamat indulása előtt kell megadni, nem kérésenként változtatni.

A natív hívás ezen felül az aktuális végrehajtószál OpenMP-beállításait menti, soros végrehajtást kér, majd visszaállítja azokat. Ez közvetlen helyi indításkor, az `OMP_THREAD_LIMIT` változó nélkül is érvényes. Az API-folyamat a .NET által látott processzorszám alapján legfeljebb `Math.Clamp(Environment.ProcessorCount, 1, 2)` képen végezhet egyszerre dekódolást, OCR-t és kódolást. A Tesseract felismerése 4 másodperces natív időkorlátot és megszakításjelzést kap; a mintakeresés külön legfeljebb 1 másodpercet használhat. A felismerés hibája vagy időtúllépése újrapróbálható hibát ad, ellenőrizetlen képet nem mentünk az R2-be.

## Felismerés és hatókör

Az újonnan feltöltött JPEG/PNG/WebP képből előbb az EXIF-orientáció szerint helyes, legfeljebb 1920 képpontos oldalhosszú felület készül. A Tesseract szövege és szókoordinátái alapján a telefonszám- és emailminták megkeresik a kitakarandó területeket. A telefonszámoknál a `+36`, `06`, tagolt belföldi és szokásos nemzetközi alakokat kezeljük; az emailcímeknél az OCR által különválasztott írásjelek és szóközök is illeszthetők. Árat, méretet, dátumot és személynevet nem célzunk.

A felismerő külön, egybájtos szürkeárnyalatos munkaképet kap. Ezen két, irányonként 41 képpontos mediánszűrés becsüli a hátteret, és kiemeli a világos környezetükből kiugró vékony, fehér betűvonásokat. A csúszó hisztogram állandó méretű; nem készül képpontonként új 41×41-es kivágás vagy rendezés. A világos régiókban a fehér vonások sötétebbé válnak a felismeréshez, a már sötét szöveg és a sötét hátterű feliratok polaritása megmarad. Ez például felhős ég elé írt fehér telefonszámnál fontos: a teljes fotóra választott küszöböt a sötét előtér határozhatja meg, így a normál OCR az egész feliratsort kihagyhatja. Az átlátszó feliratok korábbi mattolása és polaritáskezelése megmarad. Továbbra is egyetlen, négy másodperces natív időkorlátú felismerés történik; a kontrasztkiemelés csak az OCR-munkaképet módosítja, a nyilvános fotót nem.

A talált szavak területét ráhagyással, erős Gauss-elmosással és helyi színátlagolással homályosítjuk. Mindhárom nyilvános képméret ebből a közös felületből készül. Az eredeti képfájlt és a felismert szöveget nem mentjük és nem naplózzuk. A privát duplikációs ujjlenyomat még az elmosás előtt készül, a korábbi v1 jelentés megőrzésével.

Ez az új feltöltési útvonal védelme: a már kész objektumok, korábbi feltöltési bizonylatok és régi/külső HTTPS-képhivatkozások változatlanok. Nem töltünk le külső képeket OCR céljára. A telepítéskori ujjlenyomat-visszatöltés csak privát jellemzőket számol, OCR és újraközlés nélkül.

Az OCR nem garantál minden felirat felismerését: apró, halvány, áttetsző, elfordított vagy több sorba tördelt elérhetőség kimaradhat. Távoli vagy külön sorba eső részleteket szándékosan nem illesztünk össze, hogy független számokat ne minősítsünk telefonszámnak. A valódi natív felismerést és az összes tárolt képméret elmosását a kötelező egységteszt ellenőrzi.

A világos, felhős hátterű regressziós jelenet fehér telefonszámot és fehér vagy fekete emailcímet, sötét, részletgazdag előteret és normál feliratot tartalmaz. Mindkét eset hibázott a kontrasztjavítás előtt; a teszt mindhárom kódolt változatban ellenőrzi az elmosást és a normál szöveg megőrzését. A valódi hibát egy 1920×1440-es, már tárolt képpel is ellenőriztük, személyes fénykép vagy valódi elérhetőség tesztadatba másolása nélkül.

Az előfeldolgozó mediánkeresése 16-os hisztogramcsoportokat ugrik át, hogy szélsőséges fekete-fehér mintán se járja végig mind a 256 értéket minden képpontnál. Egy külön helyi, 1920×1920-as sakktáblamintás próba erre az előfeldolgozásra körülbelül 0,32 s faliórát és 0,33 s folyamat-CPU-t mért. Ez egyetlen szálon futó komponenspróba volt, nem teljes HTTP-, adatbázisos vagy Cloud Run-mérés, és nem átlagos fényképre vonatkozó teljes feltöltési idő.

## Korlátozott párhuzamosság és memória

A böngésző a nagy kiválasztott képeket helyben legfeljebb 1920 képpontos oldalhosszra méretezi és webes formátumra kódolja. Ez az előkészítés továbbra is képenként halad, hogy ne tartson egyszerre több nagy dekódolt eredetit. A végső feltöltést két folyamatos munkás végzi: amint az egyik kép feltöltése és helyi bizonylatmentése befejeződött, azonnal indíthatja a következőt. A párhuzamos válaszok helyi vázlatba mentése soros, mindig a legutóbb visszaigazolt fotólistába történik, az eredeti sorrend, képenkénti UUID, tulajdonos és munkamenet megőrzésével. Hiba után új kép már nem indul; a folyamat megvárja a megkezdett munkák és sikeres bizonylataik mentésének befejezését, majd a hiányzó képekkel újrapróbálható hibát jelez. Útvonal- vagy fiókváltás a meglévő megszakítási és munkamenet-ellenőrzésekkel leállítja az adott műveletet. A végső, sorrendezett fotólista csak az összes szükséges bizonylat után kerül az ingatlanhoz.

A HTTP-végpont folyamatonként legfeljebb két feltöltést enged be, a harmadikat már a törzs beolvasása előtt 429 válasszal elutasítja. Ez egy CPU mellett a következő kép feldolgozását átfedheti az előző R2-írásaival; a CPU-igényes rész ekkor soros marad. Legalább két látható processzor mellett legfeljebb két natív feldolgozás futhat. Az OCR-motorok ugyanekkora, igény szerint létrehozott készletből kapnak kizárólagos kölcsönzést. Egyidejű munkák külön natív handle-t használnak; a legutóbb visszaadott motor kerül először újra használatba, így a soros hívások nem inicializálnak szükségtelenül második motort. A motor képe, eredménye és adaptív állapota siker, hiba és megszakítás után is törlődik. A nem törölhető motor felszabadul, nem kerül vissza a készletbe. A natív munka végig szinkron marad a kölcsönzés alatt; megszakításkor sem marad leválasztott OCR-feladat.

A multipart-beolvasás által már pufferelt, visszatekerhető fájlstreamből készül a feltöltés pontos bájtazonosítója, majd visszatekerés után közvetlenül ebből dekódol a Skia. Nincs újabb teljes `MemoryStream`, `ToArray` és `SKData.CreateCopy` lánc. A feldolgozó a ténylegesen olvasott bájtokat és a stream hosszát is ellenőrzi; a 15 MiB/40 MP bemeneti korlát változatlan. Nem visszatekerhető hívóstreamhez egyetlen korlátozott visszatekerési puffer készül. A natív olvasás 64 KiB-os átmeneti pufferen és a fogadott képrészre korlátozott streamnézeten halad, nem veszi át a hívó streamjének tulajdonjogát. Hibás seek vagy olvasás nem dobhat kivételt natív visszahíváson keresztül; a feldolgozó biztonságos hibává alakítja, a hívó saját megszakításjelzésének elsőbbségével. A végpont az eredeti fájlstreamet az R2-írások előtt lezárja.

A privát v1 ujjlenyomat és az OCR-mattolás rövid élettartamú, csak olvasó pixelnézetet használ a teljes, módosítható galériafelület másolása helyett. A tulajdonos bitmap a nézet utolsó használatáig életben marad, és a nézet megszűnik, mielőtt a galéria pixelei módosulhatnának. Az RGBA-mattfelület a szürkeárnyalatos átalakítás után, a háttérbecslés előtt felszabadul. A két háttérbecslési segédpuffer is képpontonként egybájtos; megszakítható, soronként korlátozott munkával készülnek. A Tesseract `SetImage` saját Pix-másolatot készít az egybájtos munkaképből; az átmeneti képek a felismerés előtt törlődnek és felszabadulnak. Az elmosás a kivágott terület pixeleit közvetlenül másolja, nem készít minden találathoz újabb teljes galériamásolatot. Az elkészült kivágás és a nyilvános változatok kódolás előtt immutable állapotba kerülnek; a thumbnail pixelpuffere a preview létrehozása előtt felszabadul. A v1 ujjlenyomat és az elmosás korábbi pixeleredményét külön paritástesztek őrzik.

A JPEG továbbra is használhat natív csökkentett felbontású dekódolást. A PNG az elfogadott eredeti felbontásra dekódolódik, és csak utána készül a legfeljebb 1920-as felület: 40 MP-nél a képpontonként 4 bájtos pixelpuffer önmagában körülbelül 153 MiB. A streamelés ezt a dekódolt felületet nem szünteti meg, és az inkrementális Skia PNG-dekódolás sem jelent automatikus, sorpufferes kicsinyítést. Az inputkorlátok, kimeneti méretek és kódolási minőségek nem változtak.

A galéria, thumbnail és preview kódolt bájttömbjei csak sikeres OCR és elmosás után jutnak az R2-tárolóhoz. A három változat párhuzamosan írható, de minden R2-tárolópéldány közös, folyamatonként legfeljebb három aktív PUT-ot engedő kaput használ. A HTTP-tartalom a már elkészült tömbökre hivatkozik, nem készít újabb teljes bájtmásolatokat. Egy író hibája megszakítja a testvérírókat, és a hívás mindegyik megkezdett író teljes leállását megvárja, mielőtt hibát adna vissza. Így a feltöltési lease helyreállítása, azonos kulcsok újrapróbálása és az árva objektumok takarítása nem versenyez háttérben maradt PUT-okkal. A kész bizonylat csak mindhárom tárolt változat után véglegesíthető.

## Teljes API-feltöltési sorozatok (`79de94` állapot)

Az alábbi sorozatmérés a `79de94` állapoté, a fehér feliratok szürkeárnyalatos kontrasztkiemelésének bevezetése előtt készült.

Ez a külön helyi próba már a tényleges HTTP-végpontot, tulajdonoshoz kötött feltöltési bizonylatokat, MySQL-t, OCR-t, mindhárom kódolást és aláírt HTTPS-tárhelyírásokat is tartalmazta. Nem élő Cloud Run/R2-mérés: a helyi TLS-tárhelyfixture PUT-onként 50 ms késleltetést adott, majd eldobta az adatokat. Egy tízképes sorozat tíz feltöltési POST-ból és egy végső, sorrendezett fotólista-PUT-ból állt; mindegyikhez pontosan 30 tárhely-PUT tartozott. A generálás a mérésen kívül történt, valódi levelet vagy felhasználói fotót nem használtunk.

A bemenet a PhotoBench `contact-square-1920x1920.jpg` szintetikus képe: 3,6864 MP, 122 266 bájt, telefonnal és emailcímmel. Ez a normál böngészős előkészítés legnagyobb négyzetes felülete; nem reprezentatív átlag minden fényképre. A futtató a fent megadott Debian 13 / .NET 8.0.34 / Tesseract 5.5 környezetet használta, egy ténylegesen látható CPU-val, swap nélkül. A valódi postai katalógus betöltve, a MySQL külön folyamatban volt. A CPU és az RSS az API-folyamaté; a cgroup az API-konténert méri, a tmpfs-szel és a rövid diagnosztikai kiolvasással együtt. A külön MySQL és a Cloud SQL proxy nincs ezekben benne.

Minden sikeres sor új API-konténerben, tíz bemelegítő képpel, majd három tízképes mért sorozattal készült, kényszerített GC nélkül. Az idő a három teljes sorozat átlaga, a CPU a folyamat teljes felhasznált CPU-ideje képenként. A mintavételezett RSS-csúcs a mért sorozatoké; a konténer teljes élettartamára vonatkozó cgroup-csúcs a bemelegítést is tartalmazza. A második optimalizált ismétlés újabb friss konténer volt. A megosztott gép terhelése és a natív allokátor változékonysága miatt a különbségeket nem garantált százalékos gyorsulásként kezeljük.

| Változat | API-memóriakeret | Natív mmap-küszöb | 10 kép átlagos ideje (s) | CPU/kép (ms) | Csúcs-RSS (MiB) | Cgroup-csúcs (MiB) |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Korábbi `100978`, egy feltöltés | 1 GiB | glibc alapérték | 13,93 | 1259 | 675,2 | 602,4 |
| Korábbi `100978`, egy feltöltés | 512 MiB | 128 KiB | 16,92 | 1556 | 477,3 | 358,3 |
| Optimalizált, két folyamatos feltöltés | 1 GiB | glibc alapérték | 9,45 | 935 | 723,8 | 608,7 |
| Optimalizált, két folyamatos feltöltés | 512 MiB | 128 KiB | 12,35 | 1223 | 474,4 | 365,4 |
| Ugyanez, külön megismételve | 512 MiB | 128 KiB | 10,59 | 1045 | 492,0 | 368,1 |

A korábbi és az optimalizált változat is OOM miatt leállt egy külön, hosszabb 512 MiB-os próbában az allokátor alapbeállításával. A pixelmásolatok megszüntetése tehát önmagában nem jelentett kisebb tartós RSS-t; a két teljes feltöltés átfedése további élő állapotot is tart. A választott 128 KiB-os beállítással az optimalizált változat mindkét negyvenképes futása végigment ugyanebben a keretben. A tárhelyre írt képbájtok összege minden tízképes sorozatnál azonos, 744 030 bájt volt. A külön pixelparitás- és natív felismerési tesztek az ujjlenyomat és az elmosás eredményét is ellenőrzik.

Ez rövid, felső normál felbontású sorozatpróba, nem korlátlan terhelési vagy memóriaszivárgási bizonyítás. Nem igazolja, hogy több nagy egyidejű általános API-kéréssel vagy a külön elfogadott 40 MP-os közvetlen bemenettel minden eset belefér 512 MiB-ba. A Cloud Run CPU-, memória- és példányszám-beállítása nem változott. A telepített disztribúció natív könyvtárverziói és az R2 tényleges késleltetése eltérhetnek; az eredményekből önmagukban havi költség nem számítható.

## Fejlesztői környezet

Az újraépített `.devcontainer` eleve tartalmazza a szükséges natív könyvtárat, modellt és tesztbetűkészletet. Meglévő konténerben a konfiguráció megváltoztatása után újraépítés szükséges; az adatbáziskötetet nem kell törölni.

Közvetlen Debian/Ubuntu környezetben a rendszercsomagok egyszeri telepítése:

```sh
sudo apt-get update
sudo apt-get install --no-install-recommends libtesseract5 tesseract-ocr-eng libgomp1 fonts-dejavu-core
```

A szükséges könyvtár és modell gyors ellenőrzése fordítás, letöltés és adatbázis-indítás nélkül:

```sh
bash scripts/cloud-setup.sh --check-photo-ocr
```

A szokásos `bash scripts/cloud-setup.sh` ugyanezt ellenőrzi a .NET-előkészítés előtt, és hiányzó függőség esetén telepítési útmutatóval leáll. A script nem telepít rendszercsomagokat. A tényleges natív inicializálást és képfelismerést a .NET-egységtesztek ellenőrzik; hiányzó függőség esetén ezeknek hibával kell leállniuk, nem kihagyniuk az OCR-eseteket.

A Tesseract és a modell Apache-2.0, a Leptonica BSD-2-Clause licencű. A képpel szállított forrás- és licencjelöléseket a [backend jegyzék](../backend/THIRD-PARTY-NOTICES.txt) tartalmazza; a disztribúció pontos csomagverziói és szerzői jogi állományai is a képen maradnak.

## Korábbi feldolgozási idő és memória (`100978` alapállapot)

A 2026-12-31-i mérés a `100978` alapállapot korábbi, soros feldolgozóját használta, külön OCR nélküli és OCR-es folyamatokkal. Az alábbi táblázat történeti összehasonlítás, nem a fent leírt stream-, pixel- és párhuzamossági változtatások mérése. Mind a 12 folyamat friss, hálózat nélküli Docker-konténerben futott, **1 CPU, 512 MiB memória, swap nélkül**. A valódi, 123 354 utcát tartalmazó postai katalógust a mérés előtt betöltöttük; ez a memóriaszámokban benne van. A képenkénti idő a `ProcessAsync` teljes munkája: beolvasás, dekódolás, orientáció, privát ujjlenyomat, adott esetben OCR/elmosás, majd mindhárom kódolt változat előállítása. A katalógus betöltése nem része ennek az időnek.

Környezet: x64 Debian 13, .NET 8.0.34, SkiaSharp 3.119.0, Tesseract 5.5.0, `tesseract-ocr-eng` 4.1.0, 4 113 088 bájtos fast modell. A program szerver-GC-t kér, de az egyetlen látható processzor mellett a .NET ténylegesen workstation GC-t használt. A termelési Dockerfile Debian-alapú .NET 8 képe saját disztribúciós Tesseract 5 csomagot telepít; ez a helyi mérés **nem a telepített Cloud Run HTTP/MySQL-folyamat mérése**.

Minden sorban öt egymást követő feldolgozás történt, kényszerített GC nélkül. Az első a hideg hívás; a medián és P95 a maradék négy hívásé. A P95 ilyen kis mintán a leglassabb meleg hívás, nem terheléses percentilisbecslés. Az értékek szintetikus képekre vonatkoznak; különböző feliratmennyiség és kiszolgálói terhelés mellett változhatnak.

| Bemenet | Mód | Hideg (ms) | Meleg medián (ms) | Meleg P95 (ms) | Folyamat csúcs-RSS (MiB) | Cgroup-csúcs (MiB) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 1920×1080 JPEG, elérhetőség nélkül | OCR nélkül | 369,5 | 194,9 | 309,3 | 217,7 | 149,6 |
| Ugyanez | OCR | 654,6 | 404,5 | 459,3 | 257,4 | 179,2 |
| 1920×1080 JPEG, telefon és email | OCR nélkül | 197,7 | 205,3 | 302,4 | 218,8 | 147,3 |
| Ugyanez | OCR | 709,0 | 519,0 | 617,8 | 259,4 | 180,3 |
| 1080×1920 álló JPEG | OCR nélkül | 221,4 | 290,5 | 324,9 | 218,9 | 147,5 |
| Ugyanez | OCR | 905,0 | 417,1 | 555,9 | 258,9 | 180,0 |
| 1920×1080 áttetsző WebP | OCR nélkül | 237,5 | 222,6 | 308,1 | 228,3 | 157,3 |
| Ugyanez | OCR | 1056,6 | 702,5 | 768,6 | 258,1 | 179,4 |
| 4000×3000 JPEG, 12 MP | OCR nélkül | 653,4 | 505,0 | 597,8 | 230,7 | 159,2 |
| Ugyanez | OCR | 897,0 | 612,0 | 1373,0 | 273,7 | 195,3 |
| 8000×5000 PNG, a 40 MP határon | OCR nélkül | 798,5 | 449,2 | 1096,6 | 373,6 | 303,0 |
| Ugyanez | OCR | 992,1 | 640,9 | 662,3 | 415,3 | 336,1 |

Az RSS a teljes folyamat natív memóriáját és a leképezett fájlokat is számolja; a cgroup a konténerhez ténylegesen elszámolt memóriát mutatja. A megosztott, csak olvasható fájllapok miatt itt a cgroup értéke alacsonyabb. Összehasonlításhoz mindkettőt közöljük, a konzervatívabb teljes RSS-t sem hagyjuk el. A határon lévő PNG dekódolása már OCR nélkül is sok memóriát igényel. A mérés során megszüntettünk egy felesleges Skia-pixelmásolatot, ami ennél a képnél önmagában körülbelül 153 MiB volt; a táblázat már a javított változatot mutatja. A meglévő 15 MiB/40 MP bemeneti korlát és a Cloud Run memóriabeállítása nem változott.

Egy külön, 20 egymást követő 1920×1080-as képet feldolgozó próba is végigment ugyanebben a keretben. OCR nélkül a meleg medián 215,6 ms, a folyamat csúcs-RSS-e 218,2 MiB volt; OCR-rel 413,8 ms és 263,7 MiB. Az OCR-es meleg P95 729,2 ms, a cgroup-csúcs 184,7 MiB volt. Az első feldolgozás utáni RSS 238,3 MiB-ról a huszadik után 264,1 MiB-ra nőtt, a kizárólag a próba végén kért GC után 261,7 MiB maradt. Ez rövid ismételt használati mérés, nem korlátlan futási időre szóló memóriaszivárgás-vizsgálat.

A mérés nem tartalmaz élő HTTP-kéréseket, MySQL-kapcsolatokat vagy több egyidejű alkalmazáskérést. Az 512 MiB-os helyi siker ezért önmagában nem bizonyítja, hogy a teljes kiszolgáló minden terhelés mellett belefér ugyanekkora keretbe. Ebben a korábbi alapállapotban a folyamatonkénti képfeldolgozás soros volt.

### A mérés megismétlése

A [PhotoBench](../backend/Otthonra.PhotoBench/Program.cs) kizárólag kézzel indított segédprogram, nem külön futó szolgáltatás. A képeket külön generáló folyamat készíti, így a 40 MP-os tesztkép előállítása nem szennyezi a mért folyamat memória-csúcsát. A [runner](../scripts/benchmark-photo-ocr.mjs) minden képhez és módhoz új konténert indít. Nem tölt le konténerképet: a helyi .NET-futtatót, natív könyvtárakat és a már elkészített tesztképeket csak olvasható kötésekkel használja. Az eredmény JSON-ban a környezet, hideg/meleg idő, CPU-idő, mintánkénti memória, folyamat- és cgroup-csúcs is szerepel. Felismert szöveget nem ír ki.

Az alábbi parancsok az aktuális munkafa feldolgozóját mérik. A történeti táblázat reprodukciójához a `100978` forrásállapot és az ott felsorolt futtatókörnyezet szükséges; a kézzel indított PhotoBench továbbra sem helyettesíti a teljes HTTP/MySQL-feltöltési folyamat mérését.

```sh
dotnet build backend/Otthonra.PhotoBench/Otthonra.PhotoBench.csproj --configuration Release --artifacts-path .local/photo-bench/build
dotnet .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --generate .local/photo-bench/fixtures
node scripts/benchmark-photo-ocr.mjs --dotnet-root .local/dotnet --assembly .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --output .local/photo-bench/results.json
node scripts/benchmark-photo-ocr.mjs --dotnet-root .local/dotnet --assembly .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --case contact-1920x1080.jpg --iterations 20 --output .local/photo-bench/stress-results.json
```

A `--dotnet-root` a használt Linux .NET-telepítés könyvtára legyen; a `.local/dotnet` a projekt helyi setupjának alapértelmezése. A futtatóhoz helyi Docker szükséges. A generáláshoz és a natív tesztekhez használt DejaVu betűkészlet az előbbi fejlesztői csomaglistában szerepel.
