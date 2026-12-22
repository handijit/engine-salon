import { box, page, sign } from "./parts";

/** The client's name, day and signature; the guardian's beside a child's. */
const SIGNER = `<div class="hd-signs">
${sign("MÜŞTERİ", '{{signer}}{{#if signature}}<br><img src="{{signature | image}}" alt="" style="max-height:18mm;max-width:50mm">{{/if}}')}
{{#if guardian}}${sign("VELİ YA DA VASİ", "{{guardian}}")}{{/if}}
${sign("TARİH", "{{signedOn | day}}")}
</div>`;

const ANSWERS = `{{#if answers}}<table class="hd-table"><tbody>
{{#each answers as answer}}<tr><td>{{answer.label}}</td><td class="hd-text">{{answer.value}}</td></tr>{{/each}}
</tbody></table>{{/if}}`;

const WITHDRAWN = `{{#if withdrawnOn}}<p class="hd-note">Bu onay {{withdrawnOn | day}} günü geri alındı.</p>{{/if}}`;

/**
 * The document of a signed form. Its text is the kind's own (İşyeri Açma Yön. art. 11, 13, 16;
 * KVKK art. 5, 6, 10): health and photo permissions are a page and a signature of their own.
 */
const CONSENT = page(
  "consent",
  `${WITHDRAWN}
{{#if isInfo}}
<div class="hd-boxes">
${box("MÜŞTERİ", "{{client}}", 2)}
${box("TARİH", "{{signedOn | day}}")}
${box("UZMAN", '{{staff | default:"–"}}')}
${box("UYGULAMA", "{{service}}", 2)}
${box("BÖLGE", '{{region | default:"–"}}')}
${box("CİHAZ YA DA ÜRÜN", '{{device | default:"–"}}')}
</div>
<ul>
<li>Bu uygulama güzellik ve bakım amaçlıdır; tıbbi tedavi değildir.</li>
<li>Nasıl yapılacağı, süresi ve seans aralığı bana anlatıldı: <span class="hd-text">{{about}}</span></li>
<li>Görülebilecek etkiler anlatıldı: <span class="hd-text">{{effects}}</span></li>
<li>Öncesinde ve sonrasında dikkat edeceklerim: <span class="hd-text">{{care}}</span></li>
<li>Beklenmeyen bir etki olursa uygulamayı durdurabilirim, salonu ararım ve gerekirse hekime giderim.</li>
<li>Sorularımı sordum. İstediğim an vazgeçebilirim.</li>
</ul>
{{#if isLaser}}<p>Uygulama yalnız tüy alma amaçlıdır; 600–1200 nm yoğun atımlı ışık (IPL) ya da 20 J/cm² sınırını aşmayan, epilasyon için üretilmiş seri atışlı diode lazerle yapılır. Cihaz: {{device | default:"–"}}. Uygulayanın belgesi: {{certificate | default:"–"}}.</p>{{/if}}
{{#if body}}<p class="hd-text">{{body}}</p>{{/if}}
${ANSWERS}
<p>Bu bilgilerle uygulamanın yapılmasını kabul ediyorum. Bu imza, salonun kusurundan doğan haklarımı ortadan kaldırmaz.</p>
${SIGNER}
{{else if isHealth}}
<div class="hd-boxes">
${box("MÜŞTERİ", "{{client}}", 2)}
${box("TARİH", "{{signedOn | day}}")}
${box("SONUÇ", "{{outcome}}")}
</div>
{{#if body}}<p class="hd-text">{{body}}</p>{{/if}}
{{#if healthConsent}}${ANSWERS}
<p>Verdiğim bilgiler doğrudur; değişirse bildiririm.</p>{{else}}<p>Sağlık bilgisinin kaydedilmesine rıza verilmediği için cevaplar yazılmadı.</p>{{/if}}
${SIGNER}
<div class="hd-page-break"></div>
<h2>Açık rıza: sağlık bilgisi</h2>
<p>Ön değerlendirmede verdiğim sağlık bilgilerinin, yalnız istediğim uygulamanın bana uygun olup olmadığını belirlemek için {{firm}} tarafından kaydedilmesine:</p>
<ul class="hd-checks">
<li class="hd-check{{#if healthConsent}} hd-check--on{{/if}}">rıza veriyorum</li>
<li class="hd-check{{#unless healthConsent}} hd-check--on{{/unless}}">rıza vermiyorum</li>
</ul>
<p>Rızamı istediğim zaman yazılı olarak geri alabilirim.</p>
${SIGNER}
{{else if isPhoto}}
<h2>Açık rıza: fotoğraf</h2>
<p>{{firm}} tarafından çekilen öncesi ve sonrası fotoğraflarımın:</p>
<ul class="hd-checks">
<li class="hd-check{{#if photoKeep}} hd-check--on{{/if}}">yalnız uygulamamın takibi için dosyamda saklanmasına rıza veriyorum</li>
{{#if place}}<li class="hd-check{{#if photoPublish}} hd-check--on{{/if}}">salonun {{place}} hesabında yayımlanmasına rıza veriyorum</li>{{/if}}
<li class="hd-check{{#unless photoKeep}} hd-check--on{{/unless}}">rıza vermiyorum</li>
</ul>
<p>İzin vermemem alacağım hizmeti ve bedelini etkilemez. İznimi istediğim zaman yazılı olarak geri alabilirim; bunun üzerine fotoğraf yayından kaldırılır.</p>
{{#if body}}<p class="hd-text">{{body}}</p>{{/if}}
${SIGNER}
{{else if isDisclosure}}
<h2>Kişisel verileriniz hakkında bilgilendirme</h2>
<p><strong>Veri sorumlusu:</strong> {{firm}}{{#if address}}, {{address}}{{/if}}{{#if phone}}, {{phone}}{{/if}}</p>
<p><strong>Hangi verileriniz:</strong> Kimlik ve iletişim bilgileriniz; randevu, hizmet, paket, ödeme ve borç kayıtlarınız; saç, cilt ve renk notlarınız. Ayrı rıza verirseniz sağlık bilginiz ve fotoğrafınız.</p>
<p><strong>Neden ve hangi hukuki sebeple:</strong> Randevu ve hizmeti yürütmek (6698 md. 5/2-c); fatura düzenlemek (md. 5/2-ç); alacağı izlemek (md. 5/2-e). Sağlık bilgisi ve fotoğraf yalnız açık rızanızla (md. 5/1, 6/3-a).</p>
<p><strong>Nasıl topluyoruz:</strong> Sizden, form ve bilgisayar kaydıyla.</p>
<p><strong>Kimlerle, neden paylaşıyoruz:</strong> Fatura bilgileri Gelir İdaresi Başkanlığı'na ve mali müşavire. Sağlık bilgisi kimseyle paylaşılmaz.</p>
{{#if body}}<p class="hd-text">{{body}}</p>{{/if}}
<p><strong>Haklarınız (6698 sayılı Kanun, madde 11):</strong> Bize başvurarak;</p>
<ul>
<li>verinizin işlenip işlenmediğini öğrenebilir, işlenmişse bilgi isteyebilirsiniz,</li>
<li>neden işlendiğini ve amacına uygun kullanılıp kullanılmadığını öğrenebilirsiniz,</li>
<li>yurt içinde ya da yurt dışında kimlere aktarıldığını öğrenebilirsiniz,</li>
<li>eksik ya da yanlış verinin düzeltilmesini isteyebilirsiniz,</li>
<li>kanundaki koşullar oluşmuşsa silinmesini ya da yok edilmesini isteyebilirsiniz,</li>
<li>düzeltme ve silmenin, verinin aktarıldığı kişilere bildirilmesini isteyebilirsiniz,</li>
<li>yalnız otomatik sistemlerle yapılan bir inceleme sonucunda aleyhinize çıkan sonuca itiraz edebilirsiniz,</li>
<li>kanuna aykırı işleme yüzünden zarar gördüyseniz zararınızın giderilmesini isteyebilirsiniz.</li>
</ul>
<p>Başvurunuzu yukarıdaki adrese yazılı olarak yapabilirsiniz.</p>
<p>Bu metni okudum, bilgilendirildim.</p>
${SIGNER}
{{else}}
<div class="hd-boxes">
${box("MÜŞTERİ", "{{client}}", 3)}
${box("TARİH", "{{signedOn | day}}")}
</div>
<p class="hd-text">{{body}}</p>
${ANSWERS}
${SIGNER}
{{/if}}`
);

export { CONSENT };
