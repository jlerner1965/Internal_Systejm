// The script that runs inside the Google Ads account, as Marketing → Google
// Ads hands it over: this system's address and the script's key written in.
// Google Ads scripts run modern JavaScript; this one sticks to plain
// functions and string joins, so nothing in it reads as a template here.
//
// Once a day it asks the system (GET /api/ads/sync) which won business to
// report and which ad clicks it needs the campaign of, uploads the
// conversions, and sends back (POST) each campaign's last 30 days, the search
// terms and the clicks it found. See server/src/ads.js for the other side.
export function adsScript({ url, key }) {
  return `/**
 * AragoCor system <-> Google Ads. Runs once a day.
 *
 * 1. Reports won business to Google Ads as offline conversions, by the
 *    click it came from: a lead that qualified, a sample shipped, a quote
 *    accepted, a customer who paid. Google then bids for the clicks that
 *    become customers, not just the ones that fill in a form.
 * 2. Sends the AragoCor system each campaign's last 30 days, the search
 *    terms, and the campaign / ad group / keyword behind each lead's click —
 *    and whether auto-tagging is on and the conversion actions exist, which
 *    the system's Setup page checks.
 *
 * The key below is this script's password to the system. Keep it out of
 * email and chat; a new key (Marketing -> Google Ads -> Connection) retires it.
 */
var SYSTEM_URL = ${JSON.stringify(url)};
var KEY = ${JSON.stringify(key)};

function main() {
  var errors = [];
  var todo = talk('get');
  var sent = uploadConversions(todo.conversions || [], errors);
  var terms = searchTerms(errors);
  var result = talk('post', {
    account: account(errors),
    days: campaignDays(errors),
    search_terms: terms, // left out if the report failed, so the last ones stay
    clicks: findClicks(todo.clicks || [], errors),
    sent: sent,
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

function campaignDays(errors) {
  var out = [];
  try {
    var rows = AdsApp.search(
      'SELECT segments.date, campaign.id, campaign.name, metrics.impressions, metrics.clicks, metrics.cost_micros, ' +
      'metrics.conversions, metrics.conversions_value FROM campaign WHERE segments.date DURING LAST_30_DAYS');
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
