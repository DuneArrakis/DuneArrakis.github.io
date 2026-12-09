---
layout: null
---
(() => {
  "use strict";

  const section = document.querySelector("[data-diary-date]");
  if (!section || typeof Intl === "undefined" || !Intl.DateTimeFormat) return;
  const calendar = new Intl.DateTimeFormat("zh-CN-u-ca-chinese", {
    month: "long", day: "numeric", timeZone: "Asia/Shanghai"
  });
  if (calendar.resolvedOptions().calendar !== "chinese" || !calendar.formatToParts) return;

  // The long month name distinguishes 六月 from 闰六月.
  function lunarDay(date) {
    return calendar.formatToParts(new Date(date + "T12:00:00+08:00"))
      .filter((part) => part.type === "month" || part.type === "day")
      .map((part) => part.value).join("/");
  }

  const diaries = [
    {% for post in site.tags['日记'] -%}
    {
      date: "{{ post.date | date: '%Y-%m-%d' }}",
      title: {{ post.title | jsonify }},
      url: {{ post.url | relative_url | jsonify }},
      excerpt: {{ post.excerpt | strip_html | normalize_whitespace | strip | truncate: 72, '…' | jsonify }}
    }{% unless forloop.last %},{% endunless %}
    {% endfor -%}
  ];
  const date = section.dataset.diaryDate;
  const day = lunarDay(date);
  const list = section.querySelector("ul");
  for (const diary of diaries) {
    if (diary.date >= date || lunarDay(diary.date) !== day) continue;
    const item = document.createElement("li");
    const time = document.createElement("time");
    time.dateTime = diary.date;
    time.textContent = diary.date.slice(0, 4) + " 年";
    const link = document.createElement("a");
    link.href = diary.url;
    link.textContent = diary.title;
    item.append(time, link);
    if (diary.excerpt) {
      const excerpt = document.createElement("p");
      excerpt.textContent = diary.excerpt;
      item.append(excerpt);
    }
    list.append(item);
  }
  section.hidden = list.childElementCount === 0;
})();
