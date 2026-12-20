# Ingatlanduplikációk és a paraméterek módosítása

A backend a lehetséges ingatlanmásolatokat belső adatként összekapcsolja. A megjelölés nem jelenik meg a felületen, az API-válaszokban vagy az értesítések között. Önmagában nem tiltja a hirdetést, nem változtatja meg az ajánlási sorrendet, a krediteket, a kapcsolatfelvételt vagy az elérhetőségekhez való hozzáférést. Magánszemélyekre és közvetítőkre ugyanaz az ellenőrzés vonatkozik, fiókok között és egy fiókon belül is.

## Tárolás és az eredeti hirdetés

A `PropertyDuplicateLinks` minden sora két ingatlant köt össze:

| Oszlop | Jelentés |
|---|---|
| `OriginalPropertyId` | A párból korábban létrehozott ingatlan; idegen kulcs a `Properties.Id` mezőre. |
| `DuplicatePropertyId` | A párból később létrehozott ingatlan; idegen kulcs a `Properties.Id` mezőre. |
| `DetectedAt` | Az első felismerés UTC-időpontja. |
| `Kind` | `suspected` vagy az erősebb egyezést jelentő `strong`. |
| `EvidenceJson` | Az első felismerés cím-, paraméter- és képegyezési bizonyítékainak összesítője. |
| `AlgorithmVersion` | A felismerési szabály verziója. |

Az első két oszlop együtt az elsődleges kulcs: ugyanaz a pár csak egyszer kerül be. A sorrendet a `Properties.CreatedAt` dönti el; azonos időpontnál a stabil ingatlanazonosító ad egyértelmű sorrendet. Az „eredeti” itt a rendszerben elsőként feladott hirdetést jelenti, **nem igazolt tulajdonost vagy kizárólagos hirdetési jogosultságot**.

A kapcsolatok páronkénti gyanút jelentenek. Az A–B és B–C kapcsolat nem állítja automatikusan, hogy A és C ugyanaz az ingatlan. Ezért nem készül olyan összevont csoport, amely egy bizonytalan egyezést minden további hirdetésre kiterjeszt.

A rögzített pár, az időpont és az első bizonyítékok későbbi paraméterátírás, képcsere vagy archiválás miatt nem törlődnek és nem módosulnak. Új kapcsolatok továbbra is hozzáadhatók. A felhasználói törlés jelenleg archiválás: a hirdetés és belső kapcsolatai megmaradnak. A külön engedélyezett, eldobható TEST-adatok telepítéskori visszaállítása ezekre az alkalmazásadatokra is vonatkozik.

## Milyen egyezést keresünk?

Az ellenőrzés a kanonikus `Properties.StreetId` és normalizált `Properties.HouseNumber` alapján keres azonos épülethez tartozó jelölteket. Az utcanév nyilvános elrejtése nem akadályozza ezt a szerveroldali összevetést. A koordináta önmagában nem lakásazonosító: ugyanabban a társasházban több különböző lakás található.

Az első szabályverzió gyanúsnak jelöli a párt, ha:

- azonos a cím és az ingatlantípus, az alapterületek eltérése legfeljebb a nagyobb terület 10%-a, a szobaszámok különbsége legfeljebb fél szoba; lakásnál és üzlethelyiségnél ehhez pontosan ismert, azonos emelet is kell; más típusoknál a két ismert telekméret legfeljebb 10%-kal térhet el;
- vagy legalább két különböző fénykép vizuálisan egyezik, akkor is, ha a címet vagy a típust másképp adták meg;
- vagy egy fénykép egyezik, és emellett a cím, a típus, az alapterület és a szobaszám is megfelel az előbbi feltételeknek.

`strong` egyezéshez legalább két különböző képegyezés, azonos cím és típus, hasonló méret és szobaszám, valamint az emeletadatok közötti ellentmondás hiánya szükséges. Egyetlen közös épületfotó nem elegendő erős egyezéshez. A többi közös ismert paramétert — például az állapotot, falazatot, építésikort, épületmagasságot és tetőtérjelölést — a belső bizonyíték összesíti. Az ár, a hirdetéscím és a leírás átírásával nem szűnik meg a már rögzített kapcsolat.

## Képujjlenyomatok

Új feltöltésnél a meglévő SkiaSharp-feldolgozás az elforgatás helyesbítése után, a feldolgozott képből helyben készít egy 64 bites dHash- és egy 64 bites aHash-értéket. Ezek a `PropertyPhotoAssets` belső, nullable mezőiben tárolódnak, verzióval és a dHash négy 16 bites keresési részével. Nem kerülnek a feltöltési bizonylatba vagy más felhasználói válaszba.

A képek közti egyezéshez legfeljebb 3 eltérő dHash-bit, legfeljebb 6 eltérő aHash-bit és legfeljebb 10%-os képarányeltérés engedett. A rendszer a túl kicsi, közel egyszínű vagy kevés képi információt tartalmazó képekhez nem használ vizuális ujjlenyomatot. Ugyanannak a képnek több változata vagy más sorrendje nem számít több külön bizonyítéknak.

Ez sok átméretezett vagy újratömörített másolatot felismerhet; erősen megvágott képre, más kameraállásra vagy minden képi átalakításra nem ad garanciát.

A telepítési inicializáló a korábban feltöltött, ingatlanhoz kötött saját R2-képeket is egyszer feldolgozza, amennyiben az R2-hozzáférés be van állítva. Kizárólag a konfigurált tároló ellenőrzött eszközazonosítójából előállított objektumkulcsot olvassa, aláírt kéréssel; tetszőleges régi vagy külső kép-URL-t nem tölt le. A feldolgozás szekvenciális, 64 soros kulcs szerinti lapokkal, legfeljebb 15 MiB-os válasszal és objektumonként 20 másodperces határidővel. A feldolgozott sor verziójelölést kap akkor is, ha a kép kevés információt tartalmaz vagy az objektum már hiányzik. Így megszakítás után folytatható, és az elkészült képeket nem tölti le minden telepítéskor újra. Jogosultsági vagy hálózati hibát nem tekint sikernek. R2-hozzáférés nélkül a meglévő képek felzárkóztatása kimarad; a cím- és paraméterellenőrzés ettől használható marad.

## Futás és teljesítmény

A felismerés a létrehozás és az érdemi paraméter- vagy képmódosítás mentési tranzakciójához tartozik. Az első telepítési inicializáló a meglévő ingatlanokat is ellenőrzi, korlátozott lapokkal és tartós folytatási állapottal. A szokásos Cloud Run-kiszolgáló indulása és a felfedezés nem futtat teljes adatállomány-ellenőrzést.

A címhez és a képujjlenyomat részeihez adatbázisindexek tartoznak. A jelöltek kulcs szerinti, korlátozott lapokban kerülnek összevetésre: a backend nem tölti a teljes hirdetés- vagy képkatalógust memóriába. A mentési ellenőrzés rövid adatbázisos zárral sorosítja a bizonyítékok felvételét, így két párhuzamos új hirdetés sem tudja kölcsönösen elkerülni az ellenőrzést. A zár nem érinti az ajánlási olvasásokat. Új külső AI/API-szolgáltatás vagy külön cloud-erőforrás nem szükséges.

## Legfeljebb két paramétermódosítás 60 nap alatt

A `PropertyParameterEdits` tábla egy sikeresen elmentett érdemi módosításról egy sort tartalmaz: `Id`, `PropertyId` és `ChangedAt`. A `PropertyId` a `Properties.Id` idegen kulcsa; az ellenőrzés a `(PropertyId, ChangedAt)` indexet használja.

- A létrehozás nem módosítás. Egyetlen mentés akkor is egy alkalom, ha több paraméter változik.
- Gördülő, UTC szerinti 60 napos időablakban legfeljebb két alkalom engedett. A pontosan 60 napos előzmény már nem foglal helyet.
- Az ár, a képek és a leírás önmagukban bármikor változhatnak. A változatlan adatok ismételt mentése nem fogyaszt alkalmat.
- A többi szerkeszthető adat — a hirdetéscímet és a cím láthatóságát is beleértve — módosításnak számít. A parkolóhelyek puszta sorrendcseréje és a házszám azonos jelentésű formázása nem valódi változtatás.
- Az archiválás, a képférőhelyek könyvelése és a szerver által előállított koordináta-/katalógus-metaadatok nem külön felhasználói paramétermódosítások.
- Az előző érték visszaállítása is módosítás. Sikertelen validálás, visszagörgetett mentés és egy már elfogadott változat változatlan újraküldése nem fogyaszt további alkalmat.

A harmadik érdemi változtatás HTTP 409 választ kap azzal, hogy az ingatlan adatai 60 napon belül legfeljebb kétszer módosíthatók, az ár, a képek és a leírás viszont továbbra is módosítható. Ez általános szabály, nem árul el semmit a duplikációs megjelölésről. A backend a frissen zárolt adatbázissor alapján újra ellenőriz, és a módosítási előzményt ugyanabban a tranzakcióban menti: párhuzamos kérések sem használhatják fel többször az utolsó szabad alkalmat.

Meglévő hirdetésekhez nem találunk ki korábbi módosításokat: az új előzmények a funkció bevezetésétől gyűlnek. Telepítéshez a szokásos új backendkép és adatbázis-inicializáló futás szükséges; új API-kulcs vagy kézi cloudbeállítás nincs.
