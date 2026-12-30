# Utcakeresés: indulási, memória- és terhelési mérés

A **Street performance baseline** GitHub Actions-folyamat a jelenlegi, változtatás nélküli backend utcakeresését méri. Nem telepít a Google Cloudba, nem használ Google-hitelesítést vagy geokódolási kulcsot, és nem küld kérést a tesztoldalra. A mérésekhez saját, eldobható MySQL 8.4-et és az alkalmazás valódi Docker-képét indítja el a GitHub futtatógépén.

Ez az első kör kiindulási mérés: az adatbázisos vagy tömörebb memóriabeli keresésre való átállásról az eredmények alapján lehet dönteni. A folyamat nem helyettesíti a meglévő funkcionális és integrációs teszteket, és nem jelent sikeres Google Cloud-terhelési tesztet.

## Indítás és eredmények

Az első mérést az új mérési fájlokat tartalmazó pull request is elindítja. A szűk útvonal-feltétel miatt a szokásos felületi vagy üzleti változtatások PR-jeihez nem adódik hozzá ez a mérés. A workflow `main` ágra kerülése után a GitHubon az **Actions → Street performance baseline → Run workflow** gombbal indítható; választható, melyik ágon levő változatot mérje.

A futás **Summary** oldalán a tényleges eredmények összesítője jelenik meg. A `street-performance-<run ID>-<attempt>` artifact a géppel feldolgozható JSON- és az olvasható Markdown-jelentéseket tartalmazza. Az artifact 14 napig marad meg. Az API nyers naplóit, környezeti változóit és a kapcsolati konfigurációt nem tölti fel.

Ha egy lépés meghiúsul vagy nincs befejezett jelentés, a futás nem igazol sikeres vagy gyors keresést. A timeoutok és a sikertelen kérések a jelentés részei; ezeket nem szabad a válaszidő-eredményekből elhagyni.

## Mit mérünk?

- **Az utcakatalógus önálló memóriaköltsége.** Egy friss .NET-folyamat az alkalmazás saját `StreetCatalog` osztályával tölti be mind a 123 354 utcát. A jelentés külön mutatja a betöltés idejét, az allokációt, a kezelt memóriát és az operációs rendszer folyamatmemória-mutatóit. A betöltés utáni és a teljes szemétgyűjtés utáni állapot eltérő adat: egyik sem helyettesíti a teljes API memóriafogyasztását.
- **A tényleges API indulása.** Az első, üres adatbázisra történő indulás tartalmazza a katalógusok első importját és a kifejezetten engedélyezett, fiktív TEST-fixture készlet létrehozását. Ez külön szerepel a már előkészített adatbázissal, friss backendfolyamattal mért újraindulásoktól. Mindegyik újraindulás ugyanazt a `street-performance-baseline-v1` revízióazonosítót használja, ezért a tartós revíziójelölő alapján megtartja az adatokat. Azonos adatváltozatnál nem tekintjük hidegindításnak a teljes adatbázis újraimportálását vagy a tesztadatok ismételt létrehozását. Mindez csak a workflow saját, eldobható adatbázisán történik.
- **Párhuzamos gépelés.** A terhelésgenerátor olvasó HTTP-kérésekkel követi a 10, 50, 100 és 300 virtuális felhasználó gépelési ütemét, késleltetett javaslatkérésekkel és gondolkodási szünetekkel. Városi és országos, ékezetes és ékezet nélküli, népszerű és változatos keresések is szerepelnek. A virtuális felhasználók száma nem azonos az egy időpillanatban futó HTTP-kérések számával: a jelentés az elért kérésszámot és párhuzamosságot is közli.
- **Terhelés alatti viselkedés.** Fontos adat a középérték mellett a p95/p99 válaszidő, a leglassabb kérés, a hibák és timeoutok száma, az elért kérés/másodperc és az API erőforrás-használata. Az ütemezési késéseket és az el nem indult kéréseket is figyelembe kell venni: a lassuló szerver miatt visszaeső terhelést nem szabad nagy kapacitásként értékelni.

Az API és a katalógus-segédfolyamat külön konténerben **1 vCPU / 512 MiB** keretet kap. A terhelésgenerátor a futtatógépen marad. Az egyes szakaszok és a teljes workflow futási ideje korlátozott. A mérés csak a saját gép loopback címén enged HTTP-célt; nem adható meg helyette publikus vagy felhasználói cím.

## Hogyan értelmezzük?

A GitHub-futtatógép közös erőforrásaiból a MySQL és a terhelésgenerátor is fogyaszt, ezért a kapott értékek adott futási körülményekhez kötöttek. Azonos erőforráskerettel, adatkészlettel és terhelési paraméterekkel érdemes több futást összehasonlítani. A folyamatonkénti memóriamutató, a konténer teljes memóriaelszámolása és a .NET kezelt heap mérete különböző fogalmak; ezekből nem következik automatikusan az a memória, amelyet a teljes szolgáltatás minden körülmény között használni fog.

A MySQL ezen a mérésen a GitHub-futtatógépen érhető el. A mérés ezért **nem reprodukálja a Cloud SQL hálózati útját, a Cloud SQL proxy indítását, a Firebase átjáróját, a Cloud Run kérési sorát vagy az összes cloudbeli háttérterhelést**. A jelenlegi utcanév-javaslatok ráadásul memóriából készülnek; ezek terhelési eredménye nem bizonyít egy még el nem készített SQL-alapú kereső kapacitását.

A valódi Cloud Run nulláról indulásának és a Cloud SQL késleltetésének ellenőrzése későbbi, külön mérés a Google Cloud tesztkörnyezetében. A mostani folyamat eredménye elsősorban azt mutatja meg, mennyibe kerül a jelenlegi index felépítése, mennyi memóriát tart meg, és hogyan viselkedik maga az API több száz gépelő mellett ezen a gépen.

## Helyi futtatási feltételek

A folyamat Node.js 22-t, .NET 8-at és működő Linux Docker-környezetet használ. A workflow a meglévő `backend/Dockerfile` alapján helyben építi az `otthonra-street-benchmark:ci` képet; nem publikálja registrybe. A mérési segédprogramot a `backend/Otthonra.Benchmarks/Otthonra.Benchmarks.csproj` projektből teszi közzé a figyelmen kívül hagyott `.local/street-performance-tools` könyvtárba, majd ugyanabban a .NET runtime-képben futtatja, mint az API-t.

A vezérlő a következő, workflow által rögzített beállításokkal indul:

```sh
node scripts/benchmarks/run-street-benchmark.mjs
```

Az `OTTHONRA_BENCHMARK_IMAGE`, `OTTHONRA_BENCHMARK_HELPER` és `OTTHONRA_BENCHMARK_OUTPUT` változó a helyi képet, a közzétett segédprogramot és a jelentések célkönyvtárát választja ki. A MySQL-kapcsolat csak a saját, eldobható `otthonra_perf` adatbázisra mutathat. Ezek nem Google Cloud-beállítások vagy éles hitelesítő adatok.
