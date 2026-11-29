# Előállított utcakatalógus és gyorsabb indulás

Az utcakatalógus keresési indexe a .NET-build részeként készül el. A fordítás a rögzített postai forrásból kész indexet állít elő, és azt az API-ba ágyazza. Ugyanez fut a helyi build, a tesztek, a publish és a Docker-kép összeállításakor; külön kézi előállítás vagy Google Cloud-beállítás nem szükséges.

## Mit végez a build?

A .NET 8 generátor ellenőrzi a forrás verzióját és a 123 354 közterületet, normalizálja a keresési szövegeket, elkészíti a szó- és prefixindexeket, majd rendezi a keresési bejegyzéseket. Az eredmény megosztott szövegeket és számozott hivatkozásokat használ. Az állomány a build kimenete; nem kell nagy, generált bináris fájlt Gitbe tenni.

Az API új példánya ezt a kész állományt olvassa be. Az utcák feldolgozását, a keresési kulcsok előállítását és teljes rendezését nem ismétli meg. A beolvasás és az adatszerkezetek elhelyezése továbbra is igényel időt és memóriát. A keresés memóriában marad, így a gépelésenkénti javaslatokhoz nem adódik új adatbázis-hálózati kérés.

A postai katalógust nem másoljuk MySQL-be. A telepítő a csomagolt katalógussal egyszer, verziózottan ellenőrzi és szükség esetén javítja az ingatlanok utcaazonosítóit; a keresési SQL közvetlenül az ellenőrzött azonosítókkal dolgozik. A keresési azonosítók, települések, kerületek, rövidítések, címfeloldás, találati sorrend és API-válaszok nem változnak. Az index előállítása és a helyszínséma egyszerűsítése külön lépés; az aktuális tárolást a [helyszínséma leírása](LOCATION-STORAGE.md) részletezi.

## Indulási ellenőrzés

A Cloud Run SQL-proxyja és API-ja egyaránt másodpercenként kap startup ellenőrzést. Az egyes ellenőrzések időkorlátja 1 másodperc, a hibaküszöb 240, így a korábbi 240 másodperces indulási keret megmarad. Az API továbbra is megvárja a proxy sikeres ellenőrzését, a saját `/api/health` végpontja pedig ellenőrzi az adatbázist. Ezek az ellenőrzések az első siker után befejeződnek.

A sűrűbb ellenőrzés a kész állapot felismerésének várakozását csökkenti; nem indít tartósan futó példányt, nem növeli a minimum példányszámot, és nem változtatja az erőforráskeretet vagy a jogosultságokat.

## Ellenőrzés és mérés

A tesztek a korábbi kereső megőrzött, kizárólag tesztben használt változatával vetik össze az új katalógust. A teljes postai készlet adatai mellett ékezetes és rövidített nevek, települések, budapesti kerületek, irányítószámok, több szóból álló lekérdezések, címfeloldás és találati sorrend is szerepel az összehasonlításban. Hibás vagy hiányos indexnél nincs csendes visszaállás a régi, lassú futásidejű indexépítésre.

A GitHub Actions összehasonlító mérés azonos runneren, friss folyamatokban futtatja a régi és az új változatot. Külön értelmezzük a betöltési időt, CPU-időt, ténylegesen megtartott memóriát és kumulatív allokációt. Utóbbi nem az egyszerre elfoglalt RAM. A GitHub-runner eredménye nem azonos a Cloud Run, Cloud SQL és proxy együttes indulási idejével; annak ellenőrzése teszttelepítés után lehetséges.

A korábbi, 2026. november 29-i Cloud Run-naplóban 11 normál hidegindítás 20,3–20,5 másodperc alatt lett kész, ebből a katalógus feldolgozása 7,2–8,0 másodperc volt. Ez az optimalizálás előtti mérés. A telepítéskori első tesztadatfeltöltés külön, 35,4 másodperces indulást eredményezett, és nem része a normál hidegindítások összehasonlításának.

## Telepítés

Új API-kép és új Cloud Run-revízió szükséges. A szokásos teszttelepítési workflow a generátort és az indexet automatikusan buildeli, és a rövidebb startup periódust is alkalmazza. Nem kell új API-kulcs, titok vagy infrastruktúra. Az új TEST-revízióhoz a meglévő szabály szerint egyszer friss példakészlet tartozik; ugyanazon revízió későbbi indulásai megőrzik a tesztelés közbeni módosításokat.

A korábbi ideiglenes indulási diagnosztika külön ágon marad, nem szükséges a termék optimalizálásához. A tényleges Cloud Run-gyorsulást kizárólag az új változat ottani mérése után lehet számszerűsíteni.
