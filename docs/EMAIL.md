# E-mail-küldés Amazon SES-szel

A backend az Amazon SES v2 HTTPS API-jával küldi a hatjegyű e-mail-megerősítő kódot és megerősítő hivatkozást, a jelszó-visszaállító hivatkozást és a felhasználó által engedélyezett értesítő leveleket. Alapértelmezésben a levélküldés ki van kapcsolva. A telepítés önmagában nem hoz létre AWS-fiókot, SES-identitást vagy fizetős AWS-csomagot, és a tesztek nem küldenek valódi levelet.

A jelenlegi útmutató a Google Cloud TEST környezethez készült: `ingatlan-513620`, `otthonra-api-dev`, a meglévő Firebase Hosting-cím. A Google-erőforrások régiója marad `europe-west1`; az SES külön, Frankfurtban, `eu-central-1` régióban működik. Az éles domain és éles hozzáférések külön konfigurációt igényelnek.

## 1. AWS-fiók és SES

Az [Amazon SES konzolban](https://console.aws.amazon.com/ses/) válaszd az **Europe (Frankfurt) / eu-central-1** régiót. A küldőazonosítók, a sandbox-állapot és a küldési keret régiónként külön vannak nyilvántartva; minden következő SES-lépést ugyanitt végezz el.

A használatalapú **à-la-carte** számlázást válaszd, megosztott IP-címekkel. Az új SES-fiókoknál a konzol más alapcsomagot is felajánlhat; ellenőrizd az aktuális csomagot az [AWS árlistája](https://aws.amazon.com/ses/pricing/) alapján. Ehhez az integrációhoz nem szükséges dedikált IP, Pro/Enterprise-csomag, Mail Manager vagy külön kézbesítési optimalizáló kiegészítő. A sandbox nem jelent korlátlan ingyenes küldést.

Nem kell Amazon WorkMail vagy postafiók-előfizetés pusztán a küldéshez. A domain tulajdonjogát DNS-sel igazoljuk. Ha azt szeretnéd, hogy a feladócímre érkező válaszokat ember is olvassa, ahhoz külön működő postafiókot vagy továbbítást kell beállítanod; ezt az SES-küldés nem helyettesíti.

## 2. Feladó domain, DKIM, SPF és DMARC

A példák a `lakaspiac.com` domaint és a `noreply@lakaspiac.com` feladót használják. Csak saját, ténylegesen kezelt domaint adj meg.

1. Az SES **Verified identities → Create identity → Domain** pontjában add hozzá a domaint, és válaszd az **Easy DKIM** hitelesítést. Az SES által kiírt DNS-rekordokat másold a domain DNS-kezelőjébe. Cloudflare esetén a DKIM CNAME-rekordok **DNS only** módban legyenek. Várd meg a sikeres domain- és DKIM-ellenőrzést. [Hivatalos Easy DKIM útmutató](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dkim-easy.html).
2. A **Custom MAIL FROM** aldomain opcionális; az alapértelmezett SES MAIL FROM használata is megfelelő, ha a fődomain DKIM-aláírása biztosítja a DMARC-illeszkedést. Egyedi MAIL FROM használatakor például `bounce.lakaspiac.com` adható meg. Ezt az aldomaint más célra, felhasználói postafiókhoz vagy a látható feladócím domainjeként ne használd. A konzol által megadott MX- és TXT-rekordokat add hozzá. Frankfurtban ezek jellemzően:

   | Típus | Név | Érték |
   | --- | --- | --- |
   | MX | `bounce.lakaspiac.com` | `10 feedback-smtp.eu-central-1.amazonses.com` |
   | TXT | `bounce.lakaspiac.com` | `v=spf1 include:amazonses.com ~all` |

   Mindig a saját SES-konzolod pontos értékei legyenek mérvadók. Ugyanazon névhez ne hozz létre két külön SPF-rekordot. A fődomain meglévő levelezési MX/SPF-beállításait ezek miatt nem kell lecserélni. [Hivatalos MAIL FROM útmutató](https://docs.aws.amazon.com/ses/latest/dg/mail-from.html).
3. Ellenőrizd a fődomain DMARC-beállítását. Ha még nincs, induló megfigyelő rekord lehet a `_dmarc.lakaspiac.com` TXT-rekord `v=DMARC1; p=none;` értékkel. Meglévő szigorúbb szabályt ne gyengíts. A DMARC sikeréhez a feladóval illeszkedő, sikeres DKIM vagy SPF szükséges; a DMARC önmagában nem igazolja a feladót. Az egyedi MAIL FROM kikapcsolásakor csak annak külön MX/SPF rekordjait távolítsd el, a DKIM CNAME és DMARC rekordokat tartsd meg. DNS TTL beállításakor figyelj a konzol mértékegységére: 300 másodperc = 5 perc. [Hivatalos DMARC útmutató](https://docs.aws.amazon.com/ses/latest/dg/send-email-authentication-dmarc.html).

## 3. Sandbox és tesztcímzettek

Első kipróbáláshoz maradhatsz az SES sandboxban. Ilyenkor **a tényleges tesztcímzett e-mail-címét is igazolni kell** az SES-ben, ugyanabban a régióban; nem elég csak a feladó domaint hitelesíteni. A sandbox alapkorlátja 200 levél / 24 óra és 1 levél / másodperc. Az AWS jóváhagyása és a tényleges fiókkvóta az irányadó.

Nyilvános indulás előtt az **Account dashboard → Request production access** felületen kérj **Transactional** küldési hozzáférést. Ezután a címzetteket már nem kell egyesével igazolni az AWS-nél, a feladóazonosítót azonban továbbra is igen. A TEST alkalmazás saját címzettengedélyezési listája ettől **megmarad**. [Hivatalos sandbox és production access leírás](https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html).

A `.local`, `.test`, `.invalid`, `.example` végű kitalált címekre a backend közvetlenül soha nem küld levelet. Alapértelmezésben a meglévő `@otthonra.local` tesztfiókok levelei sem kézbesülnek. Az alábbi DEV átirányítással ezek működése is kipróbálható egy valódi postafiókban.

A teljes SES-konfigurációhoz opcionálisan add hozzá a `emailDevRecipient` mezőt a `.local/gcp/dev-config.json` fájlban és a `GCP_DEV_CONFIG` repository variable-ben:

```json
"emailDevRecipient": "tester@lakaspiac.com"
```

A példabeli cím helyére saját, elérhető tesztpostafiókot írj. Ugyanez a cím szerepeljen az `emailAllowedRecipients` listában, és sandboxban az SES-ben is legyen igazolva. Az üres, hibás, kitalált vagy a listából hiányzó célcímet a deploy elutasítja; a címzettet nem naplózza és nem publikálja a frontend konfigurációjában. A bootstrap újrafuttatása megtartja a beállítást. Ha a mezőt elhagyod, a korábbi, felhasználói címenként ellenőrzött működés marad.

Az átirányítás **kizárólag `Deployment__Environment=test` esetén működik**. Ilyenkor minden engedélyezett fióklevél és értesítő levél tényleges SES-címzettje a megadott postafiók, a felhasználó címétől függetlenül, a kitalált tesztfiókokat is beleértve. A fiókok címei, a megerősítő kódok és a sorba állított levelek fiókhoz rendelése nem változik. Az értesítési preferenciák és a már olvasott értesítések kihagyása továbbra is érvényes; a korábbi tesztértesítéseket nem küldjük ki visszamenőleg. Normál éles környezet a beállítást figyelmen kívül hagyja; önmagában az ASP.NET `Development` környezete sem aktiválja. A CI külön levélrögzítője továbbra sem használ SES-t, és az eredeti címekkel teszteli a fiókok elkülönítését.

## 4. Szűk jogosultságú AWS API-kulcs

Külön IAM-felhasználót hozz létre ehhez a DEV küldőhöz, konzolos belépés nélkül. Programozott **AWS access key ID + secret access key** pár szükséges. **Nem SES SMTP-jelszót** használunk, és nem AWS root-kulcsot. [Az API- és SMTP-hitelesítők különbsége](https://docs.aws.amazon.com/ses/latest/dg/send-email-concepts-credentials.html).

A felhasználó engedélye csak a szükséges feladóra terjedjen ki. A következő policyban az `AWS_ACCOUNT_ID` helyére a saját AWS-fiókod 12 számjegyű azonosítója kerüljön; a domaint és a feladót is igazítsd a hitelesített saját értékekhez:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": "ses:SendEmail",
    "Resource": "arn:aws:ses:eu-central-1:AWS_ACCOUNT_ID:identity/lakaspiac.com",
    "Condition": {"StringEquals": {"ses:FromAddress": "noreply@lakaspiac.com"}}
  }]
}
```

Nem szükséges `AmazonSESFullAccess`, identitáslétrehozás vagy más AWS-szolgáltatás kezelése. A policy a SES v2 `SendEmail` API-ra vonatkozik. [Hivatalos SES IAM-feltételek](https://docs.aws.amazon.com/ses/latest/dg/control-user-access.html), [SES v2 SendEmail](https://docs.aws.amazon.com/ses/latest/APIReference-V2/API_SendEmail.html).

## 5. Kulcsok a Google Secret Managerbe

A következő parancsokat **te futtasd a saját Google Cloud Shellben**, az `ingatlan-513620` projekt kezelésére jogosult fiókkal. A kulcsokat ne küldd chatben, ne írd a repóba, a `GCP_DEV_CONFIG` változóba vagy parancssori argumentumba.

A két titkot első alkalommal hozd létre. Ha már léteznek, ezt a létrehozó blokkot hagyd ki; új kulcshoz csak új titokverzió szükséges:

```bash
(
  set -e
  set +x
  for lakaspiac_ses_secret in otthonra-ses-access-key-dev otthonra-ses-secret-key-dev; do
    gcloud secrets create "$lakaspiac_ses_secret" \
      --project=ingatlan-513620 --replication-policy=automatic
  done
)
```

A két értéket külön, rejtett bevitellel add meg. Először az AWS **access key ID**, utána a **secret access key** értékét kéri. A bemenet nem kerül a shell előzményeibe:

```bash
(
  set -e
  set +x
  for lakaspiac_ses_secret in otthonra-ses-access-key-dev otthonra-ses-secret-key-dev; do
    read -r -s -p "$lakaspiac_ses_secret értéke: " lakaspiac_ses_value
    printf '\n'
    [[ -n "$lakaspiac_ses_value" ]] || { printf 'Üres értéket nem mentünk.\n' >&2; exit 1; }
    printf '%s' "$lakaspiac_ses_value" | gcloud secrets versions add "$lakaspiac_ses_secret" \
      --project=ingatlan-513620 --data-file=-
    unset lakaspiac_ses_value
  done
)
```

Ezután a futtató szolgáltatásfióknak olvasási jog kell a két titok **értékére**, a deploy-fióknak pedig csak a **metaadataira**. A deploy előellenőrzése a legutóbbi verzió `ENABLED` állapotát ellenőrzi, és nem olvassa ki a titokértéket:

```bash
(
  set -e
  for lakaspiac_ses_secret in otthonra-ses-access-key-dev otthonra-ses-secret-key-dev; do
    gcloud secrets add-iam-policy-binding "$lakaspiac_ses_secret" --project=ingatlan-513620 \
      --member=serviceAccount:otthonra-runtime-dev@ingatlan-513620.iam.gserviceaccount.com \
      --role=roles/secretmanager.secretAccessor
    gcloud secrets add-iam-policy-binding "$lakaspiac_ses_secret" --project=ingatlan-513620 \
      --member=serviceAccount:otthonra-deploy-dev@ingatlan-513620.iam.gserviceaccount.com \
      --role=roles/secretmanager.viewer
  done
)
```

## 6. Nem titkos DEV konfiguráció és bekapcsolás

A már klónozott repó könyvtárában legyen elérhető a bootstrap által létrehozott `.local/gcp/dev-config.json`. Az alábbi blokk a meglévő R2-, geokódoló- és Google-erőforrás-beállításokat megtartja. Csak a SES feladóját, a valódi tesztcímzetteket és a Secret Manager **erőforrásneveit** adja hozzá. Az AWS-kulcsokat itt nem kéri és nem menti el.

```bash
(
  set -e
  read -r -p 'Feladó e-mail-címe: ' LAKASPIAC_EMAIL_FROM_ADDRESS
  read -r -p 'Engedélyezett valós tesztcímzettek, vesszővel elválasztva: ' LAKASPIAC_EMAIL_ALLOWED_RECIPIENTS
  export LAKASPIAC_EMAIL_FROM_ADDRESS LAKASPIAC_EMAIL_ALLOWED_RECIPIENTS
  node --input-type=module <<'NODE'
import {writeFile} from 'node:fs/promises';
import {DEV_SES_EMAIL, readDevConfig, validateDevConfig} from './scripts/gcp/prepare-site.mjs';
const path = '.local/gcp/dev-config.json';
const previous = await readDevConfig(path);
const config = validateDevConfig({...previous, ...DEV_SES_EMAIL,
  emailEnabled: false,
  emailFromAddress: process.env.LAKASPIAC_EMAIL_FROM_ADDRESS.trim(),
  emailFromName: 'lakáspiac.com',
  emailPublicOrigin: `https://${previous.siteId}.web.app`,
  emailAllowedRecipients: process.env.LAKASPIAC_EMAIL_ALLOWED_RECIPIENTS.split(',').map(value => value.trim()).filter(Boolean)
});
await writeFile(path, JSON.stringify(config, null, 2) + '\n', {mode: 0o600});
console.log('A DEV SES konfiguráció elkészült; a küldés külön bekapcsolást igényel.');
NODE
)
```

A `emailPublicOrigin` a TEST Hosting **pontos HTTPS originje**, záró perjel és útvonal nélkül. A backend a megerősítő, jelszó-visszaállító és értesítési hivatkozásokat ebből állítja elő, nem a kérés `Host` fejlécéből. Ide nem kerül az SES végpontja, a MAIL FROM aldomain vagy a majdani éles oldal. A fenti parancs a meglévő `siteId` alapján helyesen állítja be.

A regisztráció megerősítő levele kódot és egyszer használható, 15 percig érvényes hivatkozást is tartalmaz. A hivatkozás az alkalmazásban megerősítést kér; puszta megnyitása nem módosítja a fiókot. Új tabban ugyanabban a böngészőprofilban és pontosan ugyanazon az alkalmazáscímen folytatható a folyamat. A piszkozat és a képek addig helyben maradnak; eltérő vagy közben módosított piszkozatot a hivatkozás nem menthet el automatikusan. Ha a böngésző kizárólagos tabközi zárolása nem elérhető, a megerősítés sikerülhet, de a helyi piszkozatot külön újra meg kell nyitni a mentéshez. Másik böngészőből történő folytatás jelenleg nem támogatott. A kódmező támogatja az egyszer használatos kódok böngészős kitöltését és a Beillesztés gombot. Visszatéréskor automatikus vágólapkitöltés csak a már engedélyezett böngészőjogosultság mellett próbálható, és nem írhat felül beírt értéket.

Az első SES-teszt deployhoz:

```bash
bash scripts/gcp/run-dev.sh --deploy-only --ses-email --r2-images --google-geocoding
```

A korábban használt R2/geokódolási kapcsolókat tartsd meg; ha az adott szolgáltatást nem használod, a hozzá tartozó kapcsolót hagyd el. A `--ses-email` csak a teljes, előzetesen ellenőrzött SES-konfigurációt kapcsolja be az adott kiadásban, a mentett manifestet nem írja át. Hiányos konfigurációnál, hiányzó titoknál vagy letiltott legutóbbi titokverziónál a deploy megáll az adatbázis/API frissítése előtt. A titokmetaadatok ellenőrzése nem helyettesíti az AWS-kulcs és feladójog tényleges kézbesítési próbáját.

GitHub Actions esetén a `.local/gcp/dev-config.json` **nem titkos** tartalmával frissítsd a `GCP_DEV_CONFIG` repository variable-t. A kulcsok továbbra is kizárólag a Secret Managerben maradnak. A **Deploy Google Cloud test** workflow **use_ses_email** opciója alapból be van pipálva; a futtatáshoz a teljes SES-konfiguráció és a meglévő titkok szükségesek.

Ha később külön kapcsoló nélkül is engedélyezni akarod a küldést, a teljes mentett konfigurációban állítsd a `emailEnabled` értékét `true`-ra, és ezt vidd át a GitHub-változóba is. Ha ott már `true`, a workflow-jelölő kikapcsolása önmagában nem tiltja le: a jelölő csak bekapcsolásra szolgál. Letiltáshoz legyen a mentett érték `false`, és ne add meg a `--ses-email` kapcsolót. A bootstrap újrafuttatása megtartja a teljes, ugyanahhoz a DEV projekthez tartozó konfigurációt.

## 7. Ellenőrzés és működés

1. Átirányítás nélkül valódi, a DEV listán szereplő címmel regisztrálj; `emailDevRecipient` esetén más, szintaktikailag érvényes fiókcímmel is próbálkozhatsz. A hatjegyű kódot és megerősítő hivatkozást tartalmazó levelet az adott működés tényleges címzettjénél keresd, ellenőrizd a feladót és a spam mappát is. Sandboxban a tényleges címzettet előbb az AWS-ben is igazold. Add meg a kódot a regisztrációnál megnyitott oldalon, vagy használd a hivatkozást ugyanabban a böngészőprofilban. Próbáld ki az új tabban folytatást helyi képekkel is; a régi tab ne indítson második mentést. A megerősítésig nincs hirdetésmentés vagy hozzáférés a fiók privát funkcióihoz. A kód és a hivatkozás 15 percig érvényes; öt hibás kódpróba után új kód szükséges. Újraküldés legkorábban egy perc után kérhető, óránként legfeljebb ötször, és érvényteleníti a korábbi kódot és hivatkozást.
2. Próbáld ki az elfelejtett jelszó folyamatát. A publikus válasz nem árulja el, létezik-e az adott fiók; a felület nem állítja, hogy kézbesített levelet, ha ebben a környezetben a küldés nincs beállítva.
3. Saját ellenőrzött tesztfiókkal ellenőrizd az értesítési beállításokat és egy engedélyezett esemény levelét. Az `Emailes értesítések` szekció négy fiókszintű opciót tartalmaz, minden képernyőn egymás alatt. Az új találatok értesítése kizárólag hirdetésenként, a meglévő csengővel kapcsolható: nincs hozzá globális kapcsoló. Egy korábban kikapcsolt fiókszintű új-találat beállítás már nem tiltja a profilhoz kért leveleket. DEV átirányítással a kitalált tesztkatalógus fiókjainak új eseményeiről is a megadott postafiókba érkeznek levelek. Más környezetben a kitalált címek kizárása megmarad.

A kód automatikus felismerését a böngészőnek jelöljük (`autocomplete="one-time-code"`), de az e-mail-kliensben egykattintásos másolást nem lehet minden platformon kikényszeríteni. Visszatéréskor a weboldal megpróbálja kitölteni az üres kódmezőt a vágólapról, ha az olvasási jogosultság már engedélyezett; új jogosultságkérést ehhez nem nyit és nem küldi be automatikusan a kódot. A Beillesztés gomb kifejezett kattintásra is használható; ha ezt a böngésző nem engedi, a kód kézzel beírható vagy a szokásos módon beilleszthető. A jelszó-visszaállítás külön, lejáró hivatkozással működik.

A küldési szándékot az adatbázis outboxa tárolja, a backend dolgozza fel. A szokásos hirdetés-, döntés- és üzenetmentést az értesítő levelek küldése nem késlelteti. A fiókműveleteknél a már eltárolt levél azonnali, korlátozott idejű küldési kísérletet is kaphat; sikertelenség esetén a háttérfeldolgozás újrapróbálhatja. A feladó/origin/kulcsok vagy a DEV címzettlista hiánya nem alakítja az alkalmazás mentési műveleteit sikertelen levélküldéssé. A tényleges kézbesíthetőség az AWS-ben ellenőrzött identitástól, kvótától és címzettől is függ.

A levelek HTML-címe a tárgy márkaelőtag nélküli része. Közvetlenül alatta normál betűmérettel a „Kedves [keresztnév],” megszólítás szerepel. Az „Üdvözlettel: / A lakáspiac.com csapata” aláírást közös lábléc követi a sötét–narancs logófelirattal és az „Ahol a jó üzlet rád talál.” szlogennel. Az értesítő levelek leiratkozási linkje kisebb, visszafogott szövegként ebben a láblécben található; a fiókmegerősítő és jelszó-visszaállító leveleken nincs ilyen link. Új találat esetén a link kizárólag az érintett hirdetés értesítését kapcsolja ki. Több hirdetés napi összesítése mindegyik hirdetéshez külön tartalmat és a közös láblécben külön, címmel azonosított leiratkozási linket tartalmaz. A hirdetéscímekhez nem adunk névelőt vagy idézőjelet. A kapcsolatfelvételi levelek időpontjai mellett a Megtekintem gomb, az üzenetes levelekben Megtekintés gomb szerepel. A hirdetéscímeket, pénzmozgásokat és visszajelzési adatokat a konkrét értesítés forrásából töltjük, az éppen aktív profiltól függetlenül. A statisztika, felfedezés és képszerkesztő gombjai az adott saját profilhoz, a pénzügyi gombok a Pénzügyeim oldalra vezetnek.

Kölcsönös érdeklődés létrejöttekor az éppen elfogadó fél nem kap külön emailt a saját döntéséről; csak a másik félnek készül ilyen levél, ha az értesítési beállításai engedik. Az alkalmazáson belüli értesítés és azonnali visszajelzés mindkét oldalon megmarad.

A kölcsönös érdeklődés tárgya és levélcíme: „Kölcsönös az érdeklődés! [Név] és te most már felvehetitek a kapcsolatot.” A megszólítás után az adott profil szerepének megfelelő mondat, majd egymás mellett a két hirdetés négyzetes kártyája szerepel: balra a címzett saját hirdetése, jobbra a másik félé, közöttük kapcsolódást jelző ikon. A kártyák a hirdetések adatlapjára mutatnak, és címet, főbb paramétereket, valamint ingatlanképet vagy keresésikont tartalmaznak. A levél a konkrét párosításból készül, az aktív profiltól függetlenül. A másik fél privát árkerete és pontos címe nem kerül bele; lejárt fizetett kép nem jelenik meg. Törölt vagy nem elérhető hirdetés helyén semleges helyettesítő marad. Ezután a korábbi kapcsolatfelvételi felhívás és beszélgetésgomb következik.

Az aláírás lakáspiac.com felirata minden HTML-levélben a konfigurált főoldalra mutat, és a sima szöveges változat is tartalmazza a főoldal címét. A visszajelzés-csomag befejezéséről vagy határidejének eléréséről szóló levelek a „visszajelzés-csomagod lezárult” megfogalmazást használják, a Statisztikák oldalon is „Lezárult” a korábbi „Lejárt” csomagállapot felirata. Az időzítés és a visszatérítési szabályok megmaradnak.

A lejáró kapcsolatfelvételi kérelem levele „Reagálj rá, míg nem késő!” szöveget használ; a Megtekintem gomb kék, lekerekített kiegészítő művelet a dátumok mellett. Ingatlanhoz tartozó új találatnál a levél új ingatlan-keresőkről szól, és az adott ingatlan felfedezéséhez vezet. A kérelmi kredit-visszatérítések egyesével mennek ki, ezért a szöveg „Egy kapcsolatfelvételi kérelmed…” kezdetű, az egyetlen visszatérítés összegével.

A fizetett képek lejáratáról szóló levél jelzi a végleges törlésig hátralévő, legfeljebb 14 napos megújítási lehetőséget. A Képek megújítása gomb az adott hirdetés képszerkesztő oldalát nyitja; önmagában nem vásárol újra képet és nem von le kreditet. A lejárat előtti figyelmeztetést nem használjuk, a korábbi lejárat utáni újravásárlási szabályok megmaradnak.

Cloud Run nulla példányra skálázhat, ezért a küldési feldolgozás nem támaszkodhat kizárólag egy folyamatosan futó memóriabeli időzítőre. A meglévő, óránként UTC `:17`-kor futó `otthonra-refunds-dev` Scheduler-feladat adja az időzített felébresztést és az esedékes háttérmunka pótlását. A beállítás nem hoz létre külön SES-es Scheduler-feladatot vagy állandóan futó API-példányt. A feladat működésének és jogosultságainak leírása a [Google Cloud útmutatóban](GOOGLE-CLOUD-TEST.md#frissítés-az-automatikus-kreditvisszatérítéshez) található.

Az új ajánlásokról szóló leveleket körülbelül napi összesítésként küldjük: a feldolgozás 23 órás összevonási ablakkal és címzettenkénti várakozással dolgozik. Az óránként sikeresen futó háttérellenőrzés mellett az esedékes küldés legfeljebb körülbelül egy napon belül megtörténik; időzítő- vagy szolgáltatáskiesés ezt késleltetheti. Egy értesítő levél `/#notifications?notification=<GUID>` hivatkozása a bejelentkezés és szükség esetén az email-megerősítés után az adott fiókhoz tartozó eseményt nyitja meg. A kérelem Elfogadom/Elutasítom gombjai az alkalmazásban megerősítést kérnek, a levél vagy a link előnézete nem hoz döntést. Az üzenetes gombok az értesítés pontos beszélgetéséhez vezetnek. Egy félbehagyott helyi hirdetéspiszkozatot ez a belépési útvonal nem ment el automatikusan.

## 8. Telepítéshez kötött TEST levélesetek

A **Deploy Google Cloud test** workflow **Test emails** jelölője alapból ki van kapcsolva. Csak az adott telepítéshez kapcsolja be az előkészített, időzített levéleseteket. Szükséges a működő SES-konfiguráció és az `emailAllowedRecipients` listában szereplő `emailDevRecipient` átirányítás. A jelölő kihagyása minden új kiadás ideiglenes `emailTestScenarios` értékét `false`-ra állítja, akkor is, ha egy régebbi konfigurációban `true` maradt; a mentett manifestet nem írja át.

A levélesetek élesítése az API és a Hosting sikeres ellenőrzése után történik. A workflow ekkor kér egy friss, a rögzített TEST API-címre szóló Google ID tokent a meglévő telepítési szolgáltatásfiókhoz. Egy védett POST élesíti az aktuális revízió próbáját, a futtató egyszer megvárja a szerver által visszaadott határidőt és további öt másodpercet — első futáskor körülbelül 65 másodpercet —, majd egy második POST feldolgozza az esedékes eseteket. Nem készül új Cloud Scheduler-feladat, állandó időzítő, szolgáltatásfiók vagy IAM-jogosultság. Az inicializáló nem kapja meg sem a próbafuttatás kapcsolóját, sem az SES kulcsait; a célzott fiók beállításait csak a kiadás utáni élesítés módosítja.

Az `aktivitas-elado@otthonra.local` fiók minden emailes értesítési beállítása ki van kapcsolva az új TEST-adatbetöltés után. A bejelölt próba bekapcsolja ezeket, és „Időzített e-mail-próba:” kezdetű saját ingatlant és keresést készít; a fiók korábbi aktív profilját megtartja. Az egyszeri feldolgozás hét levelet készít: képlejárat, meg nem nézett elküldött kérelem utáni kredit-visszatérítés, bejövő kérelem lejárati figyelmeztetése, visszajelzés-csomag lejárata és visszatérítése, valamint új találat a saját ingatlanhoz és a saját kereséshez. A kapcsoló nélkül ezek a külön próbaadatok és az egyszeri feldolgozás nem jönnek létre.

Az események a szokásos backend-szabályokkal keletkeznek. Csak ennek a próbának a levelei kapnak azonnali, külön kézbesítést, hogy mindkét új találati levél megvizsgálható legyen; a rendes napi összevonás, az óránkénti ellenőrzés és a többi fiók beállításai változatlanok. A próba közben kikapcsolt értesítést vagy már elolvasott eseményt a küldés továbbra is kihagyja.

Cloud Shellből ugyanez kifejezetten kérhető a szokásos kapcsolók mellett:

```bash
bash scripts/gcp/run-dev.sh --deploy-only --ses-email --test-emails
```

A többi használt kapcsolót, például a `--r2-images` és `--google-geocoding` értékeket tartsd meg. A parancssori útvonal még az adatbázis vagy az alkalmazás módosítása előtt ellenőrzi, hogy az aktuális Google-fiók képes-e ID tokent kérni a meglévő `otthonra-deploy-dev` szolgáltatásfiók nevében. Ha erre nincs jogosultsága, a parancs megáll, és a támogatott GitHub-workflow használatát kéri; nem ad magának új jogosultságot. A tényleges feldolgozáshoz az ellenőrzött telepítés után új tokent kér. A workflow belső `--defer-test-emails` kapcsolója csak a késői OIDC-hitelesítéshez szükséges átadást készíti elő.

Egy bizonytalan hálózati vagy HTTP-hibára a futtató nem ismétli meg automatikusan a módosító kérést. Azonos revízió kézi ismétlése a szerver eredeti határidejét és egyszeri bizonylatait használja; egy már befejezett próba nem indít új levélküldést. A napló csak az állapotot és összesített darabszámokat tartalmazza, tokent, címzettet és levéltartalmat nem. A kapcsoló egy későbbi tényleges TEST telepítéskor valódi leveleket küldhet az engedélyezett átirányítási címre; az automatizált tesztek kizárólag helyettesített HTTP- és Google-parancsokkal ellenőrzik ezt az útvonalat.

## Helyi fejlesztés

A `.env.example` `EMAIL_*` blokkja alapból letiltott küldést ad. A `scripts/dev.mjs` és a teljes Docker Compose azokat a backend `Email__*` konfigurációjába továbbítja. A `EMAIL_PUBLIC_ORIGIN` a megnyitott weboldal originje legyen: natív fejlesztésnél alapból `http://localhost:3000`, teljes Compose esetén `http://localhost:8080`. Távoli, továbbított fejlesztői linken annak pontos HTTPS originjét add meg. Helyi HTTP csak Development környezetben és loopback címmel engedett; a Cloud Run TEST kizárólag HTTPS-t fogad el.

Az összes backendkulcs: `Email__Enabled`, `Email__Region`, `Email__FromAddress`, `Email__FromName`, `Email__PublicOrigin`, `Email__AccessKeyId`, `Email__SecretAccessKey`, `Email__AllowedRecipients`, továbbá a csak TEST környezetben figyelembe vett `Email__DevRecipient`. Az `Email__AllowedRecipients` vesszővel elválasztott e-mail-címlista; ASP.NET konfigurációtömbként is megadható. A helyi fejlesztéshez is valódi, kifejezetten engedélyezett tesztcímzett kell. Éles AWS-hitelesítőt ne másolj a tesztkörnyezetbe.

A hitelesítőket, megerősítő kódokat, tokent tartalmazó jelszó-visszaállító linkeket és teljes e-mail-tartalmakat ne írd logba. A deploy és a tesztek a titokhivatkozásokat ellenőrzik; sikeres offline CI önmagában nem igazolja a valódi AWS-kézbesítést.
