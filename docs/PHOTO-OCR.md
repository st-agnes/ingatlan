# Fényképek helyi OCR-függőségei

A fényképfeldolgozás a Tesseract 5 C API-ját közvetlenül, az API folyamatában használja. A szükséges natív könyvtárak a `libtesseract.so.5` és a szálbeállításokhoz közvetlenül használt `libgomp.so.1`, a felismeréshez használt nyelvi adat az angol `eng.traineddata`. A Debian/Ubuntu `tesseract-ocr-eng` csomagja a `tessdata_fast` projekt egész értékű, gyors LSTM-modelljét biztosítja. Az alkalmazásnak nincs szüksége Tesseract NuGet-csomagra, OCR-parancssori programra, külön szolgáltatásra vagy fizetős API-ra.

A [backend Dockerfile](../backend/Dockerfile) a futtatóképen `--no-install-recommends` kapcsolóval a `libtesseract5`, `tesseract-ocr-eng` és `libgomp1` csomagokat kéri. A csomagkezelő ezek natív függőségeit, köztük a Leptonicát is telepíti. A kép megtartja a nem root alkalmazásfelhasználót. Az OCR nem igényel telepített betűkészletet; a tesztképek előállításához a CI és a fejlesztői konténer külön `fonts-dejavu-core` csomagot használ.

Az alapértelmezett `TESSDATA_PREFIX=/usr/share/tesseract-ocr/5/tessdata` a modellt tartalmazó könyvtárra mutat. Más helyi modellkönyvtárhoz ezt a változót kell megadni. Az `OMP_THREAD_LIMIT=1` egy OpenMP-szálra korlátozza az egyidejű natív munkát; ezt a futtatókép, a fejlesztői konténer és a CI is beállítja.

A natív hívás ezen felül az aktuális végrehajtószál OpenMP-beállításait menti, soros végrehajtást kér, majd visszaállítja azokat. Ez közvetlen helyi indításkor, az `OMP_THREAD_LIMIT` változó nélkül is érvényes. Egyszerre egy kép feldolgozása futhat az API-folyamatban. A Tesseract felismerése 4 másodperces natív időkorlátot és megszakításjelzést kap; a mintakeresés külön legfeljebb 1 másodpercet használhat. A felismerés hibája vagy időtúllépése újrapróbálható hibát ad, ellenőrizetlen képet nem mentünk az R2-be.

## Felismerés és hatókör

Az újonnan feltöltött JPEG/PNG/WebP képből előbb az EXIF-orientáció szerint helyes, legfeljebb 1920 képpontos oldalhosszú felület készül. A Tesseract szövege és szókoordinátái alapján a telefonszám- és emailminták megkeresik a kitakarandó területeket. A telefonszámoknál a `+36`, `06`, tagolt belföldi és szokásos nemzetközi alakokat kezeljük; az emailcímeknél az OCR által különválasztott írásjelek és szóközök is illeszthetők. Árat, méretet, dátumot és személynevet nem célzunk.

A talált szavak területét ráhagyással, erős Gauss-elmosással és helyi színátlagolással homályosítjuk. Mindhárom nyilvános képméret ebből a közös felületből készül. Az eredeti képfájlt és a felismert szöveget nem mentjük és nem naplózzuk. A privát duplikációs ujjlenyomat még az elmosás előtt készül, a korábbi v1 jelentés megőrzésével.

Ez az új feltöltési útvonal védelme: a már kész objektumok, korábbi feltöltési bizonylatok és régi/külső HTTPS-képhivatkozások változatlanok. Nem töltünk le külső képeket OCR céljára. A telepítéskori ujjlenyomat-visszatöltés csak privát jellemzőket számol, OCR és újraközlés nélkül.

Az OCR nem garantál minden felirat felismerését: apró, halvány, áttetsző, elfordított vagy több sorba tördelt elérhetőség kimaradhat. Távoli vagy külön sorba eső részleteket szándékosan nem illesztünk össze, hogy független számokat ne minősítsünk telefonszámnak. A valódi natív felismerést és az összes tárolt képméret elmosását a kötelező egységteszt ellenőrzi.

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

## Feldolgozási idő és memória

A 2026-12-31-i mérés a végleges feldolgozót használta, külön OCR nélküli és OCR-es folyamatokkal. Mind a 12 folyamat friss, hálózat nélküli Docker-konténerben futott, **1 CPU, 512 MiB memória, swap nélkül**. A valódi, 123 354 utcát tartalmazó postai katalógust a mérés előtt betöltöttük; ez a memóriaszámokban benne van. A képenkénti idő a `ProcessAsync` teljes munkája: beolvasás, dekódolás, orientáció, privát ujjlenyomat, adott esetben OCR/elmosás, majd mindhárom kódolt változat előállítása. A katalógus betöltése nem része ennek az időnek.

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

A mérés nem tartalmaz élő HTTP-kéréseket, MySQL-kapcsolatokat vagy több egyidejű alkalmazáskérést. Az 512 MiB-os helyi siker ezért önmagában nem bizonyítja, hogy a teljes kiszolgáló minden terhelés mellett belefér ugyanekkora keretbe. A folyamatonkénti képfeldolgozás továbbra is soros.

### A mérés megismétlése

A [PhotoBench](../backend/Otthonra.PhotoBench/Program.cs) kizárólag kézzel indított segédprogram, nem külön futó szolgáltatás. A képeket külön generáló folyamat készíti, így a 40 MP-os tesztkép előállítása nem szennyezi a mért folyamat memória-csúcsát. A [runner](../scripts/benchmark-photo-ocr.mjs) minden képhez és módhoz új konténert indít. Nem tölt le konténerképet: a helyi .NET-futtatót, natív könyvtárakat és a már elkészített tesztképeket csak olvasható kötésekkel használja. Az eredmény JSON-ban a környezet, hideg/meleg idő, CPU-idő, mintánkénti memória, folyamat- és cgroup-csúcs is szerepel. Felismert szöveget nem ír ki.

```sh
dotnet build backend/Otthonra.PhotoBench/Otthonra.PhotoBench.csproj --configuration Release --artifacts-path .local/photo-bench/build
dotnet .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --generate .local/photo-bench/fixtures
node scripts/benchmark-photo-ocr.mjs --dotnet-root .local/dotnet --assembly .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --output .local/photo-bench/results.json
node scripts/benchmark-photo-ocr.mjs --dotnet-root .local/dotnet --assembly .local/photo-bench/build/bin/Otthonra.PhotoBench/release/Otthonra.PhotoBench.dll --case contact-1920x1080.jpg --iterations 20 --output .local/photo-bench/stress-results.json
```

A `--dotnet-root` a használt Linux .NET-telepítés könyvtára legyen; a `.local/dotnet` a projekt helyi setupjának alapértelmezése. A futtatóhoz helyi Docker szükséges. A generáláshoz és a natív tesztekhez használt DejaVu betűkészlet az előbbi fejlesztői csomaglistában szerepel.
