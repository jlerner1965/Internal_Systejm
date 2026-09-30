// The script that runs inside the Google Ads account, as Marketing → Google
// Ads hands it over: this system's address and the script's key written in.
// Google Ads scripts run modern JavaScript; this one sticks to plain
// functions and string joins, so nothing in it reads as a template here.
//
// Once a day it asks the system (GET /api/ads/sync) which won business to
// report and which ad clicks it needs the campaign of, uploads the
// conversions, and sends back (POST) each campaign's last 30 days (90 on the
// first run, WP-9) with the span it asked for, the search terms and the
// clicks it found. See worker/src/ads.js for the other side.
// On its first real run it also sets the account up for the uploads: the
// conversion actions they go to, and auto-tagging.
export function adsScript({ url, key }) {
  return `/**
 * AragoCor system <-> Google Ads. Runs once a day.
 *
 * 1. Reports won business to Google Ads as offline conversions, by the
 *    click it came from: a lead that qualified, a sample shipped, a quote
 *    accepted, a customer who paid. Google then bids for the clicks that
 *    become customers, not just the ones that fill in a form.
 * 2. Sends the AragoCor system each campaign's last 30 days (the last 90 on
 *    its first run), the search
 *    terms, and the campaign / ad group / keyword behind each lead's click —
 *    and whether auto-tagging is on and the conversion actions exist, which
 *    the system's Setup page checks.
 * 3. Sets the account up for the uploads, if it is not already: makes the
 *    conversion actions they go to - as secondary actions, reported but not
 *    bid for until you make one primary - and turns auto-tagging on. It
 *    never changes or removes anything that is already there, and a Preview
 *    only says what it would do.
 *
 * The key below is this script's password to the system. Keep it out of
 * email and chat; a new key (Marketing -> Google Ads -> Script & settings)
 * retires it.
 */
var SYSTEM_URL = ${JSON.stringify(url)};
var KEY = ${JSON.stringify(key)};

function main() {
  var errors = [];
  var changes = [];
  var todo = talk('get');
  var made = setUpAccount(todo.actions || [], changes, errors);
  var sent = [];
  if (made) {
    // Google takes some hours before a new conversion action takes uploads.
    if ((todo.conversions || []).length) Logger.log(todo.conversions.length + ' conversions wait for tomorrow: a conversion action made today does not take uploads for some hours.');
  } else {
    sent = uploadConversions(todo.conversions || [], errors);
  }
  var terms = searchTerms(errors);
  var span = syncSpan(todo.first_sync === true);
  var before = errors.length;
  var days = campaignDays(span, errors);
  var result = talk('post', {
    account: account(errors),
    days: days,
    // Which days were asked for, only when all of them arrived.
    window: errors.length === before ? { from: span.from, to: span.to } : undefined,
    search_terms: terms, // left out if the report failed, so the last ones stay
    clicks: findClicks(todo.clicks || [], errors),
    sent: sent,
    changes: changes,
    errors: errors
  });
  Logger.log(result.message);
}

function talk(method, body) {
  var options = { method: method, headers: { 'X-Ads-Key': KEY }, muteHttpExceptions: true };
  if (body) {
    options.contentType = 'application/json';
    options.payload = JSON.stringify(body);
  }
  var res = UrlFetchApp.fetch(SYSTEM_URL, options);
  if (res.getResponseCode() !== 200) {
    throw new Error('The AragoCor system answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
  }
  return JSON.parse(res.getContentText());
}

// What the uploads need, made if it is missing: a conversion action for each
// name the system sends (an import of clicks, counted once per click, 90
// days back; secondary, so Google reports it but bids for it only once
// someone makes it primary), and auto-tagging, which puts the click id on
// each ad click. What is already there is left exactly as it is. Returns how
// many conversion actions it made.
function setUpAccount(actions, changes, errors) {
  var preview = AdsApp.getExecutionInfo().isPreview();
  var have = {};
  try {
    var rows = AdsApp.search("SELECT conversion_action.name FROM conversion_action WHERE conversion_action.status != 'REMOVED'");
    while (rows.hasNext()) have[rows.next().conversionAction.name] = true;
  } catch (e) {
    errors.push('Setting up the conversion actions: ' + e.message);
    return 0;
  }
  var currency = AdsApp.currentAccount().getCurrencyCode();
  var made = 0;
  actions.forEach(function (a) {
    if (!a.name || have[a.name]) return;
    if (preview) {
      Logger.log('The first real run makes the conversion action "' + a.name + '". A preview changes nothing.');
      return;
    }
    // Google may not take the category for an import in every account: then Other.
    var problem = makeAction(a, a.category || 'DEFAULT', currency);
    if (problem && a.category && a.category !== 'DEFAULT') problem = makeAction(a, 'DEFAULT', currency) && problem;
    if (problem) {
      errors.push('Making the conversion action "' + a.name + '": ' + problem);
    } else {
      made += 1;
      changes.push('made the conversion action "' + a.name + '"');
    }
  });
  try {
    var customer = AdsApp.search('SELECT customer.auto_tagging_enabled FROM customer');
    if (customer.hasNext() && customer.next().customer.autoTaggingEnabled !== true) {
      if (preview) {
        Logger.log('The first real run turns auto-tagging on. A preview changes nothing.');
      } else {
        var id = AdsApp.currentAccount().getCustomerId().replace(/-/g, '');
        var r = AdsApp.mutate({
          customerOperation: { update: { resourceName: 'customers/' + id, autoTaggingEnabled: true }, updateMask: 'autoTaggingEnabled' }
        });
        if (r.isSuccessful()) changes.push('turned auto-tagging on');
        else errors.push('Turning auto-tagging on: ' + r.getErrorMessages().join(' '));
      }
    }
  } catch (e) {
    errors.push('Turning auto-tagging on: ' + e.message);
  }
  return made;
}

// Makes one conversion action; returns what went wrong, or null.
function makeAction(a, category, currency) {
  try {
    var r = AdsApp.mutate({
      conversionActionOperation: {
        create: {
          name: a.name,
          type: 'UPLOAD_CLICKS',
          category: category,
          status: 'ENABLED',
          primaryForGoal: false,
          countingType: 'ONE_PER_CLICK',
          clickThroughLookbackWindowDays: 90,
          // A quote or an invoice brings its own amount; a lead or a sample has none.
          valueSettings: { defaultValue: 1, defaultCurrencyCode: currency, alwaysUseDefaultValue: !a.valued }
        }
      }
    });
    return r.isSuccessful() ? null : (r.getErrorMessages().join(' ') || 'Google refused it');
  } catch (e) {
    return e.message;
  }
}

// The account, and what Setup checks in it: auto-tagging, and the conversion
// actions the uploads go to (their names, types and whether they are on).
function account(errors) {
  var a = AdsApp.currentAccount();
  var out = { id: a.getCustomerId(), name: a.getName(), currency: a.getCurrencyCode(), auto_tagging: null, conversion_actions: null };
  try {
    var customer = AdsApp.search('SELECT customer.auto_tagging_enabled FROM customer');
    if (customer.hasNext()) out.auto_tagging = customer.next().customer.autoTaggingEnabled === true;
  } catch (e) {
    errors.push('Auto-tagging: ' + e.message);
  }
  try {
    var actions = AdsApp.search(
      'SELECT conversion_action.name, conversion_action.type, conversion_action.status FROM conversion_action ' +
      "WHERE conversion_action.status != 'REMOVED'");
    out.conversion_actions = [];
    while (actions.hasNext()) {
      var c = actions.next().conversionAction;
      out.conversion_actions.push({ name: c.name, type: c.type, status: c.status });
    }
  } catch (e) {
    errors.push('Conversion actions: ' + e.message);
  }
  return out;
}

function uploadConversions(list, errors) {
  if (!list.length) return [];
  if (AdsApp.getExecutionInfo().isPreview()) {
    Logger.log(list.length + ' conversions are waiting. A preview does not upload them - they go on the first real run.');
    return [];
  }
  try {
    var upload = AdsApp.bulkUploads().newCsvUpload(
      ['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency', 'Order ID'],
      { moneyInMicros: false });
    upload.forOfflineConversions();
    upload.setFileName('AragoCor won business ' + Utilities.formatDate(new Date(), AdsApp.currentAccount().getTimeZone(), 'yyyy-MM-dd'));
    list.forEach(function (c) {
      upload.append({
        'Google Click ID': c.gclid,
        'Conversion Name': c.conversion_name,
        'Conversion Time': c.conversion_time,
        'Conversion Value': c.value == null ? '' : c.value,
        'Conversion Currency': c.value == null ? '' : c.currency,
        'Order ID': c.order_id
      });
    });
    upload.apply();
    return list.map(function (c) { return c.id; });
  } catch (e) {
    errors.push('Uploading conversions: ' + e.message);
    return [];
  }
}

// The days to send, in the account's time zone: the last 30 (Google's
// LAST_30_DAYS, which ends yesterday), or on the first run the last 90, so
// the system starts with three months. The span goes with them: every day in
// it was asked for, so a day with no rows is a day nothing ran.
function syncSpan(first) {
  // Today in the account's zone, then whole calendar days back from it.
  var today = Utilities.formatDate(new Date(), AdsApp.currentAccount().getTimeZone(), 'yyyy-MM-dd');
  var daysAgo = function (n) {
    var d = new Date(today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  if (first) {
    return { from: daysAgo(90), to: daysAgo(1), where: "segments.date BETWEEN '" + daysAgo(90) + "' AND '" + daysAgo(1) + "'" };
  }
  return { from: daysAgo(30), to: daysAgo(1), where: 'segments.date DURING LAST_30_DAYS' };
}

function campaignDays(span, errors) {
  var out = [];
  try {
    var rows = AdsApp.search(
      'SELECT segments.date, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, ' +
      'metrics.conversions, metrics.conversions_value FROM campaign WHERE ' + span.where);
    while (rows.hasNext()) {
      var r = rows.next();
      out.push({
        date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
        impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0),
        cost: Number(r.metrics.costMicros || 0) / 1000000, conversions: Number(r.metrics.conversions || 0),
        conversion_value: Number(r.metrics.conversionsValue || 0)
      });
    }
  } catch (e) {
    errors.push('Campaign days: ' + e.message);
  }
  return out;
}

function searchTerms(errors) {
  try {
    var out = [];
    var rows = AdsApp.search(
      'SELECT search_term_view.search_term, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, ' +
      'metrics.conversions FROM search_term_view WHERE segments.date DURING LAST_30_DAYS AND metrics.clicks > 0 ' +
      'ORDER BY metrics.clicks DESC LIMIT 2000');
    while (rows.hasNext()) {
      var r = rows.next();
      out.push({
        term: r.searchTermView.searchTerm, campaign_name: r.campaign.name,
        impressions: Number(r.metrics.impressions || 0), clicks: Number(r.metrics.clicks || 0),
        cost: Number(r.metrics.costMicros || 0) / 1000000, conversions: Number(r.metrics.conversions || 0)
      });
    }
    return out;
  } catch (e) {
    errors.push('Search terms: ' + e.message);
    return undefined;
  }
}

// Google keeps each click for 90 days and answers for one day at a time, on
// the account's own calendar - so each click is looked up on its day there.
function findClicks(clicks, errors) {
  var zone = AdsApp.currentAccount().getTimeZone();
  var byDay = {};
  clicks.forEach(function (c) {
    var at = new Date(String(c.click_at).replace(' ', 'T') + 'Z').getTime();
    if (isNaN(at)) return;
    // A minute either way: the website notes the visit a moment after the click.
    [at - 60000, at].forEach(function (t) {
      var day = Utilities.formatDate(new Date(t), zone, 'yyyy-MM-dd');
      (byDay[day] = byDay[day] || {})[c.gclid] = true;
    });
  });
  var found = [];
  var seen = {};
  Object.keys(byDay).sort().reverse().slice(0, 40).forEach(function (day) {
    try {
      var rows = AdsApp.search(
        'SELECT click_view.gclid, segments.date, campaign.id, campaign.name, ad_group.name, ' +
        'click_view.keyword_info.text, click_view.keyword_info.match_type ' +
        "FROM click_view WHERE segments.date = '" + day + "'");
      while (rows.hasNext()) {
        var r = rows.next();
        var gclid = r.clickView && r.clickView.gclid;
        if (!gclid || !byDay[day][gclid] || seen[gclid]) continue;
        seen[gclid] = true;
        var keyword = r.clickView.keywordInfo || {};
        found.push({
          gclid: gclid, date: r.segments.date, campaign_id: String(r.campaign.id), campaign_name: r.campaign.name,
          ad_group: r.adGroup ? r.adGroup.name : null, keyword: keyword.text || null, match_type: keyword.matchType || null
        });
      }
    } catch (e) {
      errors.push('Clicks on ' + day + ': ' + e.message);
    }
  });
  return found;
}
`;
}
