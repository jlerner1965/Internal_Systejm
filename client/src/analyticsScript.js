// The script that reads Google Analytics for this system, as Marketing →
// Website analytics hands it over: this system's address and the script's key
// written in. It is a Google Apps Script (script.google.com) and runs as the
// person who sets it up, who can already see the GA4 property — so it needs
// no key file and no Google Cloud project, which is the way in when a Google
// organisation blocks key files. Like the Google Ads script (adsScript.js) it
// sticks to plain functions and string joins, so nothing in it reads as a
// template here.
//
// Once a day it asks the system (GET /api/ga4/push) for the property and the
// four report requests, runs each through Google's Analytics Data service,
// and sends back (POST) what Google answered. See server/src/ga4.js for the
// other side.
export function analyticsScript({ url, key }) {
  return `/**
 * AragoCor system <-> Google Analytics. Runs once a day.
 *
 * Reads the website's figures from Google Analytics - the last 13 months,
 * the last 90 days and the top pages - as the Google account that runs it,
 * and sends them to the AragoCor system for Marketing -> Website analytics.
 * No key file and no Google Cloud project: it reads what you can see.
 *
 * Once, by hand:
 * 1. On the left, Services -> + -> Google Analytics Data API -> Add.
 * 2. Pick setUp in the function menu at the top and press Run -> Review
 *    permissions -> choose the Google account that can see Google Analytics
 *    (not verified? Advanced -> Go to ...) -> tick Select all -> Continue.
 *    It is your own script; nobody else runs it.
 * setUp sends the figures once and sets sync to run every morning by itself.
 *
 * The key below is this script's password to the system. Keep it out of
 * email and chat; a new key (Marketing -> Website analytics) retires it.
 */
var SYSTEM_URL = ${JSON.stringify(url)};
var KEY = ${JSON.stringify(key)};
var REPORTS = ['months', 'sources', 'daily', 'pages'];
var NO_SERVICE = 'The Google Analytics Data API is not added to this project. On the left: Services -> + -> Google Analytics Data API -> Add. Then run setUp again.';

// Run once, by hand: sends the figures now, then sets sync to run every
// morning - one daily run, however often setUp is run. Every permission
// first: a box left unticked makes Google ask again here, before anything
// is sent or set to run. Only says there is nothing else to do when
// everything came through.
function setUp() {
  ScriptApp.requireAllScopes(ScriptApp.AuthMode.FULL);
  var result = sync();
  var before = 0;
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'sync') {
      ScriptApp.deleteTrigger(t);
      before += 1;
    }
  });
  ScriptApp.newTrigger('sync').timeBased().everyDays(1).atHour(6).create();
  Logger.log('Set: sync runs by itself every morning between 6 and 7' + (before ? ', in place of the daily run set before' : '') + '.');
  if (result.ok) {
    Logger.log('Nothing else to do. Marketing -> Website analytics shows the figures; if they ever stop, Executions (on the left) shows why.');
  } else {
    Logger.log('Not everything came through - fix the problems above, then run setUp again. Most often it is the Google account: it has to be one that can see the GA4 property in Google Analytics.');
  }
}

// Once a day: asks the system what to read, reads it from Google Analytics
// and sends it back. A report Google refuses goes as a problem; the others
// still go.
function sync() {
  var todo = talk('get');
  if (typeof AnalyticsData === 'undefined') {
    Logger.log(NO_SERVICE);
    talk('post', { reports: {}, account: account(), errors: [NO_SERVICE] });
    throw new Error(NO_SERVICE);
  }
  var reports = {};
  var errors = [];
  if (!todo.property_id) {
    errors.push('The AragoCor system has no GA4 property id - set it on Marketing -> Website analytics.');
  } else {
    REPORTS.forEach(function (name) {
      if (!todo.reports || !todo.reports[name]) return;
      try {
        reports[name] = plain(AnalyticsData.Properties.runReport(todo.reports[name], 'properties/' + todo.property_id));
      } catch (e) {
        errors.push('The ' + name + ' report: ' + e.message);
      }
    });
  }
  errors.forEach(function (e) { Logger.log('Problem: ' + e); });
  var result = talk('post', { reports: reports, account: account(), errors: errors });
  Logger.log('Sent to the AragoCor system: ' + result.message);
  return result;
}

function talk(method, body) {
  var options = { method: method, headers: { 'X-GA-Key': KEY }, muteHttpExceptions: true };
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

// A report as Google answered it, as plain data: the headers and the rows.
function plain(report) {
  function names(list) { return (list || []).map(function (h) { return { name: h.name }; }); }
  function values(list) { return (list || []).map(function (v) { return { value: v.value }; }); }
  return {
    dimensionHeaders: names(report.dimensionHeaders),
    metricHeaders: names(report.metricHeaders),
    rows: (report.rows || []).map(function (r) {
      return { dimensionValues: values(r.dimensionValues), metricValues: values(r.metricValues) };
    }),
    rowCount: report.rowCount || 0
  };
}

// The Google account it reads as, which the system shows on the page.
function account() {
  try {
    return Session.getEffectiveUser().getEmail();
  } catch (e) {
    return '';
  }
}
`;
}
