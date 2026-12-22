import { page, readable, sign } from "./parts";

/** Where a consumer goes with a dispute (6502 art. 68, 73). */
const DISPUTE =
  "Bu sözleşmeden doğan uyuşmazlıkta, kanundaki parasal sınıra göre yerleşim yerinizdeki ya da işlemin yapıldığı yerdeki tüketici hakem heyetine ya da tüketici mahkemesine başvurabilirsiniz.";

const PARTIES = `<p><strong>Salon:</strong> {{firm.name}}{{#if firm.address}}, {{firm.address}}{{/if}}{{#if firm.phone}}, {{firm.phone}}{{/if}}<br>
<strong>Müşteri:</strong> {{client.name}}{{#if client.identity}}, {{client.identity}}{{/if}}{{#if client.address}}, {{client.address}}{{/if}}{{#if client.phone}}, {{client.phone | phone}}{{/if}}</p>`;

const SIGNATURES = `<p>Sözleşmenin bir örneğini aldım.</p>
<div class="hd-signs">
${sign("SALON", "{{firm.name}}")}
${sign("MÜŞTERİ", "{{client.name}}")}
</div>
<p class="hd-note">{{copy.label}}</p>`;

/** Two copies: one stays with the client. */
const twice = (source: string): string =>
  `{{#each copies as copy}}
{{#if copy.isSecond}}<div class="hd-page-break"></div>{{/if}}
${readable(source)}
{{/each}}`;

/** A package's contract (6502 art. 17, Taksitle Satış Yön. art. 5-7). */
const PACKAGE_CONTRACT = page(
  "package-contract",
  twice(`${PARTIES}
<table class="hd-table">
<thead><tr><th>Hizmet</th><th class="num">Seans</th><th class="num">Birim</th><th class="num">Tutar</th></tr></thead>
<tbody>{{#each lines as line}}<tr><td>{{line.name}}</td><td class="num">{{line.sessions}}</td><td class="num">{{line.unit | money}}</td><td class="num">{{line.amount | money}}</td></tr>{{/each}}</tbody>
</table>
<p>Başlangıç: {{#if startsOn}}{{startsOn | day}}{{else}}randevuyla{{/if}} · Son kullanma: {{#if expiresOn}}{{expiresOn | day}}{{else}}süresiz{{/if}}</p>
<p><strong>Peşin bedel (vergiler dahil):</strong> {{cashPrice | money}} · <strong>Peşinat:</strong> {{downPayment | money}}{{#if isInstalment}} · <strong>Vade farkı:</strong> {{charge | money}}{{#if hasCharge}} (yıllık %{{yearlyRate}}){{/if}}{{/if}} · <strong>Toplam:</strong> {{amount | money}}</p>
{{#if isInstalment}}<table class="hd-table">
<thead><tr><th>Sıra</th><th>Vade</th><th class="num">Anapara</th><th class="num">Vade farkı</th><th class="num">Vergi</th><th class="num">Taksit</th></tr></thead>
<tbody>{{#each plan as row}}<tr><td>{{row.seq}}</td><td>{{row.dueOn | day}}</td><td class="num">{{row.principal | money}}</td><td class="num">{{row.charge | money}}</td><td class="num">{{row.vat | money}}</td><td class="num">{{row.amount | money}}</td></tr>{{/each}}</tbody>
</table>{{/if}}
{{#if balance}}<p>Toplam borcunuz: {{balance | money}}</p>{{/if}}
<ol>
<li><strong>Hizmet.</strong> Salon yukarıdaki hizmetleri randevuyla, yetkili çalışanlarıyla verir. Bedel artırılmaz, yazılı olmayan ücret istenmez.</li>
<li><strong>Randevu.</strong> Randevunuzu değiştirmek için en az {{cancelHours}} saat önce haber veriniz. Salon randevuyu değiştirirse seans hakkınız eksilmez.</li>
<li><strong>Son kullanma.</strong> Hastalık, gebelik ya da salondan kaynaklanan nedenle kullanılamayan süre son kullanma tarihine eklenir. Süre sonunda kullanılmayan seansların bedeli “Paketten ayrılma” maddesine göre iade edilir.</li>
{{#if isInstalment}}<li><strong>Cayma hakkı.</strong> Sözleşme tarihinden başlayarak 7 gün içinde neden göstermeden ve ceza ödemeden cayabilirsiniz. Yazılı bildirim ya da {{firm.email}} adresine e-posta yeterlidir. Aldığımız bedeli ve belgeleri 7 gün içinde geri veririz. Bu süre dolmadan sizin onayınızla hizmete başlanırsa cayma hakkı kullanılamaz.</li>{{/if}}
<li><strong>Paketten ayrılma.</strong> Paketi istediğiniz zaman bırakabilirsiniz. Aldığınız seansların yukarıdaki birim bedeli düşülür, kalan tutar {{refundDays}} gün içinde iade edilir. Ayrıca ceza ya da kesinti uygulanmaz.</li>
{{#if isInstalment}}<li><strong>Erken ödeme.</strong> Taksitleri önceden öderseniz ödediğiniz tutara düşen vade farkı indirilir.</li>
<li><strong>Gecikme.</strong> {{#if lateRate}}Geciken taksite yıllık %{{lateRate}} gecikme faizi uygulanır.{{else}}Geciken taksite yalnız yasal gecikme faizi uygulanır.{{/if}}</li>{{/if}}
<li><strong>Sağlık.</strong> Hamilelik, cilt hastalığı, alerji, ilaç kullanımı ya da başka bir engeliniz varsa seanstan önce uzmanınıza söyleyiniz. Engel varsa seans ertelenir; hakkınız eksilmez.</li>
<li><strong>Sonuç.</strong> Sonuç kişiden kişiye değişir; salon belirli bir sonuç sözü vermez. Bu madde salonun kusurlu hizmetten doğan sorumluluğunu kaldırmaz.</li>
<li><strong>Eksik hizmet.</strong> Hizmet gereği gibi verilmezse yeniden yapılmasını, bedelden indirimi ya da sözleşmeden dönmeyi isteyebilirsiniz.</li>
<li><strong>Uyuşmazlık.</strong> ${DISPUTE}</li>
</ol>
${SIGNATURES}`)
);

/** The contract of a wedding day or another event. */
const EVENT_CONTRACT = page(
  "event-contract",
  twice(`${PARTIES}
<p><strong>Organizasyon:</strong> {{kind}} · <strong>Gün ve saat:</strong> {{eventOn | day}}{{#if eventTime}}, {{eventTime}}{{/if}}{{#if venue}} · <strong>Yer:</strong> {{venue}}{{/if}}<br>
{{#if trialOn}}<strong>Prova:</strong> {{trialOn | day}} · {{/if}}{{#if team}}<strong>Ekip:</strong> {{team}} · {{/if}}<strong>Kişi sayısı:</strong> {{people}}</p>
{{#if services}}<p><strong>Hizmetler:</strong> {{services}}</p>{{/if}}
<p><strong>Bedel (vergiler dahil):</strong> {{amount | money}} · <strong>Kapora:</strong> {{deposit | money}} · <strong>Kalan:</strong> {{remaining | money}}{{#if remainingDueOn}} ({{remainingDueOn | day}}){{/if}}</p>
<ol>
<li><strong>Hizmet.</strong> Salon yukarıdaki hizmetleri kararlaştırılan gün ve saatte, yetkili çalışanlarıyla verir. Bedel artırılmaz, yazılı olmayan ücret istenmez.</li>
<li><strong>Kapora.</strong> Kapora bağlanma parasıdır ve toplam bedelden düşülür. Cayma parası değildir.</li>
<li><strong>Tarih değişikliği.</strong> Tarih değişirse salon, boş olan yeni günde aynı bedelle hizmet verir. O gün doluysa ya da tören yapılmazsa alınmamış hizmetlerin bedeli iade edilir; salon yalnız bu iş için yaptığı ve belgelediği gideri düşebilir. Salon hizmeti veremezse bedelin tamamı iade edilir.</li>
<li><strong>Sağlık.</strong> Hamilelik, cilt hastalığı, alerji, ilaç kullanımı ya da başka bir engeliniz varsa uzmanınıza önceden söyleyiniz.</li>
<li><strong>Sonuç.</strong> Sonuç kişiden kişiye değişir; salon belirli bir sonuç sözü vermez. Bu madde salonun kusurlu hizmetten doğan sorumluluğunu kaldırmaz.</li>
<li><strong>Eksik hizmet.</strong> Hizmet gereği gibi verilmezse yeniden yapılmasını, bedelden indirimi ya da sözleşmeden dönmeyi isteyebilirsiniz.</li>
<li><strong>Uyuşmazlık.</strong> ${DISPUTE}</li>
</ol>
${SIGNATURES}`)
);

export { EVENT_CONTRACT, PACKAGE_CONTRACT };
