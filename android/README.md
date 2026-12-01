# AI Prime Studio — Android App & Google Play Store Release Guide
## Package: `com.aiprimestudio.app` | Target SDK: API 36 | Play Billing: v8.0.0

---

## 🇮🇳 हिंदी में पूरी गाइड (Step-by-Step)

मेरे भाई, आपकी ऐप का पूरा **Native Kotlin + Jetpack Compose** कोड `android/` फोल्डर में Google Play Store की नवीनतम आवश्यकताओं (Target SDK 36, Google Play Billing 8.0.0) के साथ पूरी तरह तैयार है।

### 1. Google Play Console अकाउंट (दूसरी Gmail से बनाना)
> **सवाल:** क्या Google Play Console अकाउंट दूसरी Gmail ID से बना सकते हैं?  
> **जवाब:** **हाँ, 100% बना सकते हैं!** कोई समस्या नहीं आएगी। Google Play Console केवल ऐप पब्लिश करने का स्टोर है। आपकी ऐप का डेटाबेस (Firebase), बैकएंड सर्वर और यूज़र डेटा Google Sign-In और पैकेज नेम (`com.aiprimestudio.app`) से आपस में सिंक होते हैं।

- Google Play Console पर जाएँ: https://play.google.com/console/
- अपनी किसी भी Gmail ID से साइन इन करें और **$25 (वन-टाइम फ़ीस)** देकर डेवलपर अकाउंट एक्टिवेट करें।

---

### 2. Firebase Console में Android ऐप जोड़ना
1. Firebase Console (https://console.firebase.google.com/) में जाएँ।
2. अपना Firebase प्रोजेक्ट (`ai-prime-studio` · Project Number `855598524398`) खोलें। *(नोट: Cloud Run बैकएंड होस्टिंग `gen-lang-client-0525281130` / `asia-southeast1` पर रहेगी।)*
3. **+ Add App** पर क्लिक करके **Android** चुनें और **दोनों** पैकेज रजिस्टर करें:
   - Release App: `com.aiprimestudio.app` (Release Keystore SHA-1 जोड़ें)
   - Debug App: `com.aiprimestudio.app.debug` (Debug Keystore SHA-1 जोड़ें)
4. **google-services.json** फ़ाइल डाउनलोड करें (जिसमें दोनों क्लाइंट शामिल होंगे):
   - लोकल बिल्ड के लिए इसे `android/app/google-services.json` में रखें।
   - GitHub Actions CI (`Android CI Build`) के लिए GitHub Repository Settings → Secrets → Actions में **`GOOGLE_SERVICES_JSON`** को इस नई JSON से अपडेट करें।
   *(नोट: हमने `android/app/build.gradle.kts` में ऑटो-डिटेक्ट लगा दिया है — जैसे ही आप असली फ़ाइल रखेंगे, Google Services अपने आप सक्रिय हो जाएगी!)*

---

### 3. Android Studio में ऐप खोलना और AAB (App Bundle) बनाना
1. अपने कंप्यूटर पर **Android Studio** खोलें।
2. **Open Project** पर क्लिक करके `android` फ़ोल्डर सेलेक्ट करें।
3. Gradle Sync पूरा होने दें।
4. मेन्यू से जाएँ: **Build > Generate Signed Bundle / APK**
5. **Android App Bundle (.aab)** चुनें।
6. **Create New Keystore** पर क्लिक करके पासवर्ड सेट करें और `release.keystore` सेव करें।
7. **Release** वैरिएंट सेलेक्ट करके **Create** दबाएँ।
8. कुछ ही मिनटों में आपकी प्रोडक्शन रेडी फ़ाइल बन जाएगी:  
   `android/app/release/app-release.aab`

---

### 4. Google Play Console में Subscriptions और In-App Products
Play Console के **Monetize > Subscriptions** और **In-app products** में ये प्रोडक्ट्स जोड़ें:

#### A. Subscriptions (Monetize > Subscriptions)
| Product ID | नाम | Base Plan | Offers | क्रेडिट्स व नियम |
| :--- | :--- | :--- | :--- | :--- |
| `sub_double_bonanza_weekly` | Double Bonanza | **Weekly** (Auto-renewing: ₹499/week) | **Introductory Offer**: ₹1 for 1 Day (24 घंटे) | Intro phase में 40 Credits (24 घंटे वैध); हर verified weekly renewal पर 400 Credits (7 दिन वैध) |
| `sub_weekly_creator` | Creator Weekly | **Weekly** (Auto-renewing: ₹199/week) | — | 230 Credits per cycle (7 दिन वैध) |
| `sub_monthly_creator` | Creator Monthly | **Monthly** (Auto-renewing: ₹998/month) | — | 1,200 Credits per cycle (30 दिन वैध) |

#### B. In-App Products / Top-Ups (Monetize > In-app products)
| Product ID | नाम | प्राइस | क्रेडिट्स (Lifetime / Never Expire) |
| :--- | :--- | :--- | :--- |
| `topup_49` | Starter Top-Up | ₹49 | 45 Credits (No expiry) |
| `topup_99` | Creator Top-Up | ₹99 | 95 Credits (No expiry) |
| `topup_199` | Power Top-Up | ₹199 | 200 Credits (No expiry) |
| `topup_399` | Studio Top-Up | ₹399 | 420 Credits (No expiry) |

*Google Play Console सेटअप गाइड:*
1. `sub_double_bonanza_weekly` बनाने के लिए **Create subscription** पर जाएँ, ID में `sub_double_bonanza_weekly` डालें।
2. **Base Plan** में **Auto-renewing**, Billing period: **1 week**, Price: **₹499** सेट करें।
3. उसी Base Plan पर **Add offer** क्लिक करें > **Introductory price** चुनें > Duration: **1 day** (या single payment) > Price: **₹1** सेट करें। Eligibility: New customer acquisition.
4. बैकएंड सर्वर और ऐप दोनों `sub_double_bonanza_weekly` और `plan_intro_daily` दोनों mappings को सपोर्ट करते हैं।

---

### 5. Razorpay लाइव स्थिति और UPI AutoPay
- डायग्नोस्टिक एंडपॉइंट: `GET /api/payments/razorpay/capabilities`
- जब आपने रेज़रपे डैशबोर्ड में नई लाइव कीज जनरेट करके पुरानी को डिएक्टिवेट किया, तो नए Key ID और Secret को अपने रनटाइम एनवायरनमेंट में अपडेट करना आवश्यक है।
- चाबियों के एक्टिव होने के बाद यदि `authSuccess: true` हो लेकिन `recurring.upi: false` या `recurring.upi_autopay` disabled दिखे, तो Razorpay Support टिकट में कहें कि मर्चेंट आईडी पर recurring UPI AutoPay इनेबल कर दें।

---

## 🇬🇧 Technical Reference (English)

### Architecture Highlights
- **Package Name**: `com.aiprimestudio.app`
- **Target SDK**: API 36 (Android 16 compatible)
- **Min SDK**: API 26 (Android 8.0+)
- **Framework**: Native Android Kotlin + Jetpack Compose Material 3
- **Billing**: Google Play Billing Library v8.0.0 (`BillingManager.kt`) with `PendingPurchasesParams` & auto-reconnect
- **Logging**: Level.NONE in release builds (zero leakage of bearer or purchase tokens)
- **Signing**: Safe Release Signing config reading from environment / keystore file
- **Icons**: Adaptive vector launcher icons included in `res/mipmap-anydpi-v26`
- **Unified Ledger**: Shared Firestore wallet balance across Web & Android
