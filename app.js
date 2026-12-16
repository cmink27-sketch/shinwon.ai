(function () {
  'use strict';

  var content = window.APP_CONTENT;
  var appRoot = document.getElementById('app');

  // 메모리에만 유지되는 상태 (어디에도 저장하거나 전송하지 않음)
  var state = {
    screen: 'start', // 'start' | 'value' | 'pledge' | 'comics' | 'comic-watch' | 'missions' | 'mission-play'
    valueIndex: 0,
    galleryValueIndex: 0,
    step: 'explain', // 'comic' | 'explain' | 'mission' | 'promises' | 'badge'
    checkedPromises: {}, // { 'agency-0': true, ... }
    missionChoices: {}, // { agency: 0, ... }
    missionProgress: {}, // { agency: { pickedOrders: [], doneIds: [], wrongId: '', showHint: false, completed: false } }
    galleryMissionProgress: {}, // 미션 모아보기 전용 진행 상태 (학생 배지/본 진행과 분리)
    earnedBadges: [], // ['agency', ...]
    prevEarnedCount: 0,
    studentId: '',
    studentName: '',
    pledgeQuote: content.defaultPledgeQuote || '',
    signatureStrokes: [], // [[{x, y}, ...]] (0~1 정규화 좌표)
    statusMessage: '',
    comicCutIndex: 0,
    comicReady: false,
    soundEnabled: true,
  };

  var comicTimerId = null;
  var comicRafId = null;
  var comicStartTime = 0;
  var lockerOpenTimerId = null;
  var comicAudioEl = typeof Audio !== 'undefined' ? new Audio() : null;

  var ALL_STEP_META = [
    { key: 'comic', label: '만화' },
    { key: 'explain', label: '설명' },
    { key: 'mission', label: '미션' },
    { key: 'promises', label: '약속' },
    { key: 'badge', label: '배지' },
  ];

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getPromiseText(item) {
    return typeof item === 'string' ? item : item && item.text ? item.text : '';
  }

  function getPromiseSource(item) {
    return typeof item === 'object' && item && item.source ? item.source : '';
  }

  function formatKoreanDate(date) {
    return (
      date.getFullYear() +
      '년 ' +
      (date.getMonth() + 1) +
      '월 ' +
      date.getDate() +
      '일'
    );
  }

  function getComicPanels(val) {
    if (val && val.comic && Array.isArray(val.comic.panels) && val.comic.panels.length > 0) {
      return val.comic.panels;
    }
    return [];
  }

  function hasComic(val) {
    return Boolean(
      getComicPanels(val).length > 0 ||
        (val.comic && val.comic.imageUrl && val.comic.imageUrl.trim() !== '')
    );
  }

  var INTERACTIVE_MISSION_TYPES = ['sequence', 'dismiss', 'rewrite', 'redact', 'stamp'];

  function isInteractiveMission(val) {
    return Boolean(
      val &&
        val.mission &&
        INTERACTIVE_MISSION_TYPES.indexOf(val.mission.type) !== -1 &&
        Array.isArray(val.mission.items) &&
        val.mission.items.length > 0
    );
  }

  function hasMission(val) {
    if (!val || !val.mission) return false;
    if (isInteractiveMission(val)) {
      return true;
    }
    return Boolean(val.mission.prompt && val.mission.prompt.trim() !== '');
  }

  function createEmptyMissionProgress() {
    return {
      pickedOrders: [],
      doneIds: [],
      wrongId: '',
      showHint: false,
      completed: false,
    };
  }

  function getMissionProgress(val, isGallery) {
    if (!val) return createEmptyMissionProgress();
    var store = isGallery ? state.galleryMissionProgress : state.missionProgress;
    if (!store[val.id]) {
      store[val.id] = createEmptyMissionProgress();
    }
    return store[val.id];
  }

  function getMissionTargetIds(mission) {
    if (!mission || !Array.isArray(mission.items)) return [];
    var type = mission.type;
    var ids = [];
    for (var i = 0; i < mission.items.length; i++) {
      var item = mission.items[i];
      if (
        (type === 'dismiss' && item.shouldDismiss) ||
        (type === 'rewrite' && item.needsRewrite) ||
        (type === 'redact' && item.needsRedact) ||
        (type === 'stamp' && item.needsStamp) ||
        type === 'sequence'
      ) {
        ids.push(item.id);
      }
    }
    return ids;
  }

  function getActiveSteps(val) {
    var steps = [];
    if (hasComic(val)) steps.push('comic');
    steps.push('explain');
    if (hasMission(val)) steps.push('mission');
    steps.push('promises');
    steps.push('badge');
    return steps;
  }

  function isBadgeEarned(valueId) {
    return state.earnedBadges.indexOf(valueId) !== -1;
  }

  function isAllPromisesChecked(val) {
    for (var i = 0; i < val.promises.length; i++) {
      if (!state.checkedPromises[val.id + '-' + i]) {
        return false;
      }
    }
    return true;
  }

  function countCheckedPromises(val) {
    var count = 0;
    for (var i = 0; i < val.promises.length; i++) {
      if (state.checkedPromises[val.id + '-' + i]) {
        count++;
      }
    }
    return count;
  }

  function getValueColorStyle(val) {
    if (!val) return '';
    var accent = val.keyColor || '#1D4ED8';
    var ink = val.keyInk || '#FFFFFF';
    var textColor = val.keyTextColor || accent;
    return (
      '--val-accent:' +
      escapeHtml(accent) +
      ';--val-accent-ink:' +
      escapeHtml(ink) +
      ';--val-accent-text:' +
      escapeHtml(textColor) +
      ';'
    );
  }

  function hasAnyAiBadge() {
    for (var i = 0; i < content.values.length; i++) {
      var b = content.values[i].badge;
      if (b && b.imageUrl && b.imageUrl.trim() !== '' && b.isAiGenerated) {
        return true;
      }
    }
    return false;
  }

  function renderAiCreditHtml(isAiGenerated, customText, extraClass) {
    if (!isAiGenerated) return '';
    var cls = 'ai-credit' + (extraClass ? ' ' + extraClass : '');
    return '<p class="' + cls + '">' + escapeHtml(customText || content.aiCreditText || '생성형 AI로 제작') + '</p>';
  }

  function renderEmblemHtml(isSmall) {
    var emblem = content.schoolEmblem || { label: '교표 자리', imageUrl: '', isAiGenerated: false };
    var hasImg = Boolean(emblem.imageUrl && emblem.imageUrl.trim() !== '');
    var sizeClass = isSmall ? ' is-small' : '';
    var imgClass = hasImg ? ' has-image' : '';
    var inner = hasImg
      ? '<img src="' + escapeHtml(emblem.imageUrl) + '" alt="' + escapeHtml(content.schoolName + ' 교표') + '" />'
      : '<span>' + escapeHtml(emblem.label || '교표 자리') + '</span>';

    return (
      '<div class="emblem-wrap">' +
      '<div class="emblem-slot' + sizeClass + imgClass + '">' + inner + '</div>' +
      renderAiCreditHtml(hasImg && emblem.isAiGenerated) +
      '</div>'
    );
  }

  function renderBadgeBoxHtml(val, earned, hideCredit) {
    var badge = val.badge || { name: val.name, imageUrl: '', isAiGenerated: false };
    var hasImg = Boolean(badge.imageUrl && badge.imageUrl.trim() !== '');
    var stateClass = earned ? 'is-earned' : 'is-unearned';
    var imgClass = hasImg ? ' has-image' : '';
    var imgHtml = hasImg
      ? '<img src="' + escapeHtml(badge.imageUrl) + '" alt="' + escapeHtml(badge.name) + ' 배지" />'
      : '';

    return (
      '<div>' +
      '<div class="badge-box ' + stateClass + imgClass + '" style="' + getValueColorStyle(val) + '">' +
      imgHtml +
      '<span class="badge-name">' + escapeHtml(badge.name || val.name) + '</span>' +
      '<span class="badge-state">' + (earned ? 'CLEAR' : '미획득') + '</span>' +
      '</div>' +
      (hideCredit ? '' : renderAiCreditHtml(hasImg && badge.isAiGenerated, content.badgeCreditText)) +
      '</div>'
    );
  }

  function renderBackgroundLayer(isStart) {
    var bgUrl = content.backgroundImage || '';
    if (!bgUrl) return '';
    var cls = isStart ? 'app-bg-layer is-start' : 'app-bg-layer is-subtle';
    return '<div class="' + cls + '" style="background-image:url(\'' + escapeHtml(bgUrl) + '\')" aria-hidden="true"></div>';
  }

  function getNextUnlockedIndex() {
    for (var i = 0; i < content.values.length; i++) {
      if (!isBadgeEarned(content.values[i].id)) {
        return i;
      }
    }
    return content.values.length;
  }

  function renderScoreboardBar() {
    var earnedCount = state.earnedBadges.length;
    var allEarned = earnedCount === content.values.length;
    var unlockedIdx = getNextUnlockedIndex();

    var slotsHtml = content.values
      .map(function (val, idx) {
        var earned = isBadgeEarned(val.id);
        var current = state.screen === 'value' && state.valueIndex === idx;
        var unlocked = earned || idx <= unlockedIdx;
        var cls = 'score-slot';
        if (current) cls += ' is-current';
        else if (earned) cls += ' is-earned';

        return (
          '<button type="button" class="' + cls + '" style="' + getValueColorStyle(val) + '" data-action="jump-value" data-index="' + idx + '"' + (unlocked ? '' : ' disabled') + '>' +
          '<span class="tabular-nums">' + escapeHtml(val.code) + '</span>' +
          '<span>' + escapeHtml(val.name) + '</span>' +
          (earned ? '<span aria-hidden="true">✓</span>' : '') +
          '</button>'
        );
      })
      .join('');

    var pledgeShortcut =
      allEarned && state.screen !== 'pledge'
        ? '<button type="button" class="btn btn-primary btn-sm" data-action="go-pledge">다짐서 보기</button>'
        : '';

    var soundToggleHtml =
      '<button type="button" class="btn btn-sm sound-toggle-btn ' +
      (state.soundEnabled ? 'is-on' : 'is-off') +
      '" data-action="toggle-sound" aria-pressed="' +
      state.soundEnabled +
      '">' +
      (state.soundEnabled ? '소리 켜짐' : '소리 꺼짐') +
      '</button>';

    return (
      '<header class="scoreboard-bar">' +
      '<div class="scoreboard-inner">' +
      '<button type="button" class="brand-btn" data-action="go-start">' +
      '<span>' + escapeHtml(content.schoolName) + '</span>' +
      '<span aria-hidden="true">·</span>' +
      '<span>' + escapeHtml(content.promiseTitle) + '</span>' +
      '</button>' +
      '<nav class="scoreboard-slots" aria-label="5대 핵심 가치 배지 현황">' +
      slotsHtml +
      '</nav>' +
      '<div class="scoreboard-right">' +
      soundToggleHtml +
      '<div class="score-counter tabular-nums" aria-label="모은 배지 ' + earnedCount + '개 / 5개">' +
      '<span class="score-earned">' + String(earnedCount).padStart(2, '0') + '</span>' +
      ' <span class="score-total">/ 05</span>' +
      '</div>' +
      pledgeShortcut +
      '</div>' +
      '</div>' +
      '</header>'
    );
  }

  function renderStartScreen() {
    var earnedCount = state.earnedBadges.length;
    var allEarned = earnedCount === content.values.length;
    var unlockedIdx = getNextUnlockedIndex();
    var hasStarted = earnedCount > 0 || Object.keys(state.checkedPromises).length > 0;
    var emblem = content.schoolEmblem || { label: '교표 자리', imageUrl: '', isAiGenerated: false };
    var hasEmblemImg = Boolean(emblem.imageUrl && emblem.imageUrl.trim() !== '');

    var ctaHtml = '';
    if (allEarned) {
      ctaHtml =
        '<button type="button" class="btn led-btn led-btn-primary" data-action="go-pledge">다짐서 작성하기 →</button>' +
        '<button type="button" class="btn led-btn led-btn-secondary" data-action="reset-all">처음부터 다시하기</button>';
    } else if (hasStarted) {
      ctaHtml =
        '<button type="button" class="btn led-btn led-btn-primary" data-action="continue-flow">' +
        escapeHtml(content.values[unlockedIdx].code + ' ' + content.values[unlockedIdx].name) +
        ' 이어서 도전 →</button>' +
        '<button type="button" class="btn led-btn led-btn-secondary" data-action="reset-all">처음부터 다시하기</button>';
    } else {
      ctaHtml =
        '<button type="button" class="btn led-btn led-btn-primary" data-action="start-flow">01 주도성부터 시작하기 →</button>';
    }

    var ledDotsHtml = content.values
      .map(function (v) {
        return '<span class="led-dot' + (isBadgeEarned(v.id) ? ' is-lit' : '') + '"></span>';
      })
      .join('');

    var routeNodesHtml = content.values
      .map(function (val, idx) {
        var earned = isBadgeEarned(val.id);
        var isCurrent = !earned && idx === unlockedIdx;
        var isLocked = !earned && idx > unlockedIdx;
        var badge = val.badge || { name: val.name, imageUrl: '', isAiGenerated: false };

        var nodeCls = 'locker-cabinet';
        var statusText = '';
        if (earned) {
          nodeCls += ' is-earned';
          statusText = 'CLEAR ✓';
        } else if (isCurrent) {
          nodeCls += ' is-current';
          statusText = '지금 도전 ▶';
        } else {
          nodeCls += ' is-locked';
          statusText = '잠금';
        }

        var hasBadgeImg = Boolean(badge.imageUrl && badge.imageUrl.trim() !== '');
        var imgHtml = hasBadgeImg
          ? '<img src="' + escapeHtml(badge.imageUrl) + '" alt="' + escapeHtml(badge.name) + ' 배지" />'
          : '';
        var valStyle = getValueColorStyle(val);

        return (
          '<button type="button" class="' + nodeCls + '" style="' + valStyle + '" data-action="jump-value" data-index="' + idx + '"' + (isLocked ? ' disabled' : '') + '>' +
          '<div class="locker-interior" aria-hidden="true">' +
          '<div class="locker-interior-glow"></div>' +
          '<div class="locker-interior-badge">' + imgHtml + '</div>' +
          '<span class="locker-enter-label">' + escapeHtml(val.code) + ' 입장 ▶</span>' +
          '</div>' +
          '<div class="locker-door">' +
          '<div class="locker-door-top">' +
          '<span class="route-node-num tabular-nums">' + escapeHtml(val.code) + '</span>' +
          '<span class="locker-state-chip">' + (earned ? '완료' : isCurrent ? '열림' : '잠금') + '</span>' +
          '</div>' +
          '<div class="locker-louvers" aria-hidden="true"><span></span><span></span><span></span></div>' +
          '<div class="route-node-badge' + (hasBadgeImg ? ' has-image' : '') + '">' +
          imgHtml +
          '<span class="route-node-name">' + escapeHtml(badge.name || val.name) + '</span>' +
          '</div>' +
          '<div class="locker-handle" aria-hidden="true"></div>' +
          '<div class="locker-louvers is-bottom" aria-hidden="true"><span></span><span></span></div>' +
          '<span class="route-node-status">' + statusText + '</span>' +
          '</div>' +
          '</button>'
        );
      })
      .join('');

    return (
      renderBackgroundLayer(true) +
      '<main class="start-scene">' +
      '<div>' +
      '<div class="guideline-banner">' +
      '<span>' + escapeHtml(content.guidelineNotice) + '</span>' +
      '<div style="display:flex;align-items:center;gap:12px;">' +
      '<button type="button" class="btn btn-sm sound-toggle-btn ' + (state.soundEnabled ? 'is-on' : 'is-off') + '" data-action="toggle-sound" aria-pressed="' + state.soundEnabled + '">' +
      (state.soundEnabled ? '소리 켜짐' : '소리 꺼짐') +
      '</button>' +
      '</div>' +
      '</div>' +
      '<div class="start-header-panel led-scoreboard" role="region" aria-label="경기장 전광판 타이틀">' +
      '<div class="led-cell led-emblem-cell">' +
      '<div class="led-emblem-box">' +
      (hasEmblemImg
        ? '<img src="' + escapeHtml(emblem.imageUrl) + '" alt="' + escapeHtml(content.schoolName + ' 교표') + '" />'
        : '<span>' + escapeHtml(emblem.label || '교표') + '</span>') +
      '</div>' +
      '<div class="led-dots-row" aria-hidden="true">' + ledDotsHtml + '</div>' +
      '</div>' +
      '<div class="led-cell led-title-cell">' +
      '<div class="led-school-line">' + escapeHtml(content.schoolName) + ' · ' + escapeHtml(content.conceptSubtitle) + '</div>' +
      '<h1 class="start-title led-main-title">' + escapeHtml(content.promiseTitle) + '</h1>' +
      '<p class="start-subtitle led-sub-title">01번부터 하나씩 락커 문을 열어 배지를 모으고 다짐서를 완성하세요.</p>' +
      '</div>' +
      '<div class="led-cell led-score-cell">' +
      '<div class="led-score-readout" aria-label="모은 배지 ' + earnedCount + '개 / 5개">' +
      '<span class="led-score-label">BADGE</span>' +
      '<div class="led-score-digits tabular-nums">' +
      '<span class="led-digit-red">' + String(earnedCount).padStart(2, '0') + '</span>' +
      '<span class="led-digit-sep">:</span>' +
      '<span class="led-digit-yellow">05</span>' +
      '</div>' +
      '</div>' +
      '<div class="start-cta-panel">' +
      ctaHtml +
      '</div>' +
      '</div>' +
      '</div>' +
      '</div>' +
      '<section class="start-board-stage" aria-label="5대 핵심 가치 락커">' +
      '<div class="route-track">' +
      routeNodesHtml +
      '</div>' +
      renderAiCreditHtml(hasAnyAiBadge(), content.badgeCreditText, 'route-badge-credit') +
      '</section>' +
      '<footer class="start-bottom-bar">' +
      '<span class="start-hint-text">' +
      (allEarned
        ? '5개 락커를 모두 열었습니다! 다짐서를 완성해 보세요.'
        : '락커(' + escapeHtml(content.values[unlockedIdx].code + ' ' + content.values[unlockedIdx].name) + ')를 눌러 문을 열고 들어가세요.') +
      '</span>' +
      '<div class="start-bottom-actions">' +
      '<button type="button" class="btn btn-secondary btn-sm start-comics-btn" data-action="open-missions">미션 모아보기</button>' +
      '<button type="button" class="btn btn-secondary btn-sm start-comics-btn" data-action="open-comics">만화 모아보기</button>' +
      '<p class="bg-ai-credit">' + escapeHtml(content.backgroundCreditText || '배경 그림: 생성형 AI로 제작') + '</p>' +
      '</div>' +
      '</footer>' +
      '</main>'
    );
  }

  function renderMultiPanelComicStage(val) {
    var comicPanels = getComicPanels(val);
    var cutIdx = state.comicReady
      ? Math.max(0, Math.min(state.comicCutIndex, comicPanels.length - 1))
      : 0;
    var panel = comicPanels[cutIdx];
    var sideClass = panel.speakerSide === 'right' ? 'is-right' : 'is-left';
    var bubbleHtml =
      state.comicReady && panel.line && panel.line.trim() !== ''
        ? '<div class="comic-bubble ' + sideClass + '">' +
          (panel.speaker ? '<span class="comic-speaker">' + escapeHtml(panel.speaker) + '</span>' : '') +
          '<span>' + escapeHtml(panel.line) + '</span>' +
          '</div>'
        : '';
    var startOverlayHtml = !state.comicReady
      ? '<div class="comic-start-overlay">' +
        '<div class="comic-start-card">' +
        (state.soundEnabled
          ? '<p class="comic-start-desc">등장인물 목소리를 들으며<br />4컷 만화를 볼까요?</p>' +
            '<button type="button" class="btn btn-primary" data-action="start-comic-sound">소리 켜고 보기</button>'
          : '<p class="comic-start-desc">현재 소리가 꺼져 있습니다.<br />소리 없이 만화를 시작합니다.</p>' +
            '<button type="button" class="btn btn-primary" data-action="start-comic-muted">만화 시작하기</button>') +
        '</div>' +
        '</div>'
      : '';
    var initialProgress = state.comicReady ? Math.round((cutIdx / comicPanels.length) * 100) : 0;

    return (
      '<div class="comic-stage">' +
      '<div class="comic-progress-track" role="progressbar" aria-label="만화 진행 바" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + initialProgress + '">' +
      '<div id="comic-progress-fill" class="comic-progress-fill" style="width:' + initialProgress + '%;"></div>' +
      '</div>' +
      '<div class="comic-canvas-wrap">' +
      '<div class="comic-frame-card">' +
      '<img src="' + escapeHtml(panel.imageUrl) + '" alt="' + escapeHtml(panel.alt || val.name + ' 만화') + '" />' +
      bubbleHtml +
      startOverlayHtml +
      '</div>' +
      '</div>' +
      renderAiCreditHtml(Boolean(val.comic.isAiGenerated), content.comicCreditText || '그림·목소리: 생성형 AI로 제작', 'comic-ai-credit') +
      '</div>'
    );
  }

  function renderValueScreen() {
    var val = content.values[state.valueIndex];
    var activeSteps = getActiveSteps(val);
    var currentPos = activeSteps.indexOf(state.step);
    var isLastValue = state.valueIndex === content.values.length - 1;

    var breadcrumbHtml = ALL_STEP_META.map(function (meta, idx) {
      var availableIdx = activeSteps.indexOf(meta.key);
      var cls = 'step-crumb';
      if (meta.key === state.step) cls += ' is-active';
      else if (availableIdx === -1) cls += ' is-empty';
      else if (availableIdx < currentPos) cls += ' is-done';

      var prefix = idx > 0 ? '<span aria-hidden="true">→</span>' : '';
      return prefix + '<span class="' + cls + '">' + escapeHtml(meta.label) + '</span>';
    }).join('');

    var bodyHtml = '';
    var nextLabel = '다음으로 →';
    var nextDisabled = false;
    var comicPanels = getComicPanels(val);
    var isMultiComic = state.step === 'comic' && comicPanels.length > 0;

    if (state.step === 'comic') {
      if (isMultiComic) {
        nextDisabled = true;
        bodyHtml = renderMultiPanelComicStage(val);
      } else {
        var comicAudioHtml =
          val.comic.audioUrl && val.comic.audioUrl.trim() !== ''
            ? '<audio controls src="' + escapeHtml(val.comic.audioUrl) + '" style="margin-top:10px;width:100%;max-width:480px;"></audio>'
            : '';
        var showComicAiCredit = Boolean(
          val.comic.isAiGenerated && (val.comic.imageUrl || val.comic.audioUrl)
        );
        bodyHtml =
          '<div class="media-stage">' +
          '<img src="' + escapeHtml(val.comic.imageUrl) + '" alt="' + escapeHtml(val.comic.alt || val.name + ' 만화') + '" />' +
          comicAudioHtml +
          renderAiCreditHtml(showComicAiCredit, content.comicCreditText || content.aiCreditText) +
          '</div>';
      }
    } else if (state.step === 'explain') {
      var explainSrcHtml = val.explanationSource
        ? '<p class="explain-source">출처: ' + escapeHtml(val.explanationSource) + '</p>'
        : '';
      bodyHtml =
        '<div class="explain-layout">' +
        '<div class="explain-left">' +
        '<div class="explain-huge-num tabular-nums">' + escapeHtml(val.code) + '</div>' +
        '<h2 class="explain-huge-title">' + escapeHtml(val.name) + '</h2>' +
        '</div>' +
        '<div class="explain-right">' +
        '<p class="explain-text">' + escapeHtml(val.explanation) + '</p>' +
        explainSrcHtml +
        '</div>' +
        '</div>';
    } else if (state.step === 'mission') {
      if (isInteractiveMission(val)) {
        nextLabel = '약속 보러 가기 →';
        nextDisabled = !getMissionProgress(val, false).completed;
        bodyHtml = renderInteractiveMission(val, false);
      } else {
        var selected = state.missionChoices[val.id];
        var choicesHtml = (val.mission.choices || [])
          .map(function (choice, cIdx) {
            var isSel = selected === cIdx;
            return (
              '<button type="button" class="mission-choice-btn' + (isSel ? ' is-selected' : '') + '" data-action="select-mission" data-choice="' + cIdx + '">' +
              '<span>' + (cIdx + 1) + '. ' + escapeHtml(choice) + '</span>' +
              '<span>' + (isSel ? '선택됨 ✓' : '') + '</span>' +
              '</button>'
            );
          })
          .join('');

        var hasMissionImage = Boolean(val.mission.imageUrl && val.mission.imageUrl.trim() !== '');
        var hasMissionAudio = Boolean(val.mission.audioUrl && val.mission.audioUrl.trim() !== '');
        var missionMediaHtml =
          hasMissionImage || hasMissionAudio
            ? '<div style="margin-bottom:12px;">' +
              (hasMissionImage
                ? '<img src="' + escapeHtml(val.mission.imageUrl) + '" alt="' + escapeHtml(val.name) + ' 미션 그림" style="max-height:180px;border:2px solid #141414;" />'
                : '') +
              (hasMissionAudio
                ? '<audio controls src="' + escapeHtml(val.mission.audioUrl) + '" style="display:block;margin-top:8px;width:100%;max-width:480px;"></audio>'
                : '') +
              renderAiCreditHtml(val.mission.isAiGenerated) +
              '</div>'
            : '';

        bodyHtml =
          '<div class="mission-layout">' +
          missionMediaHtml +
          '<p class="mission-prompt">' + escapeHtml(val.mission.prompt) + '</p>' +
          '<div class="mission-choices">' + choicesHtml + '</div>' +
          '</div>';

        if ((val.mission.choices || []).length > 0 && typeof selected !== 'number') {
          nextDisabled = true;
        }
      }
    } else if (state.step === 'promises') {
      var checkedCnt = countCheckedPromises(val);
      nextLabel = '배지 받기 →';
      nextDisabled = !isAllPromisesChecked(val);

      var promisesHtml = val.promises
        .map(function (promiseItem, pIdx) {
          var key = val.id + '-' + pIdx;
          var checked = Boolean(state.checkedPromises[key]);
          var pText = getPromiseText(promiseItem);
          var pSource = getPromiseSource(promiseItem);
          return (
            '<button type="button" class="promise-btn' + (checked ? ' is-checked' : '') + '" data-action="toggle-promise" data-pid="' + escapeHtml(key) + '" aria-pressed="' + checked + '">' +
            '<span class="promise-checkbox" aria-hidden="true">' + (checked ? '✓' : '') + '</span>' +
            '<span class="promise-index tabular-nums">0' + (pIdx + 1) + '</span>' +
            '<span class="promise-body">' +
            '<span class="promise-text">' + escapeHtml(pText) + '</span>' +
            (pSource ? '<span class="promise-source">(' + escapeHtml(pSource) + ')</span>' : '') +
            '</span>' +
            '</button>'
          );
        })
        .join('');

      bodyHtml =
        '<div class="promises-wrap">' +
        '<div class="promises-top">' +
        '<h2 class="promises-heading">' + escapeHtml(val.name) + ' 약속 3가지를 모두 확인하세요</h2>' +
        '<span class="promises-count tabular-nums">확인 ' + checkedCnt + ' / ' + val.promises.length + '</span>' +
        '</div>' +
        '<div class="promises-grid">' +
        promisesHtml +
        '</div>' +
        '</div>';
    } else if (state.step === 'badge') {
      var hasStampImg = Boolean(val.badge.imageUrl && val.badge.imageUrl.trim() !== '');
      nextLabel = isLastValue ? '다짐서 작성하기 →' : '다음 가치로 이동 →';

      bodyHtml =
        '<div class="badge-reveal-grid">' +
        '<div class="badge-scoreboard-panel">' +
        '<span class="scoreboard-label">TEAM SCOREBOARD</span>' +
        '<div class="scoreboard-digits tabular-nums">' +
        '<span id="scoreboard-countup" class="scoreboard-big">' + String(state.prevEarnedCount).padStart(2, '0') + '</span>' +
        '<span class="scoreboard-slash">/ 05</span>' +
        '</div>' +
        '<p class="badge-reveal-caption">' + escapeHtml(val.code + ' ' + val.name) + ' 배지를 획득했습니다.</p>' +
        '</div>' +
        '<div class="badge-stamp-panel">' +
        '<div class="badge-stamp-card' + (hasStampImg ? ' has-image' : '') + '">' +
        (hasStampImg
          ? '<img class="badge-stamp-img" src="' + escapeHtml(val.badge.imageUrl) + '" alt="' + escapeHtml(val.badge.name) + ' 배지" />'
          : '') +
        '<div class="badge-stamp-code">' + escapeHtml(content.schoolName) + ' · ' + escapeHtml(val.code) + '</div>' +
        '<div class="badge-stamp-name">' + escapeHtml(val.badge.name || val.name) + '</div>' +
        '<div class="badge-stamp-clear">CLEAR</div>' +
        '</div>' +
        renderAiCreditHtml(hasStampImg && val.badge.isAiGenerated, content.badgeCreditText) +
        '</div>' +
        '</div>';
    }

    var isInteractive = state.step === 'mission' && isInteractiveMission(val);
    var footerRightHtml = isInteractive
      ? '<span class="footer-note">' +
        (getMissionProgress(val, false).completed ? '미션 완료 ✓' : '미션을 완료하면 약속으로 이동해요') +
        '</span>'
      : '<button type="button" class="btn btn-primary" data-action="next-step"' + (nextDisabled ? ' disabled' : '') + '>' + nextLabel + '</button>';

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container" style="' + getValueColorStyle(val) + '">' +
      '<div class="frame-box">' +
      '<div class="stage-header">' +
      '<div class="stage-title-group">' +
      '<span class="stage-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
      '<h1 class="stage-title">' + escapeHtml(val.name) + '</h1>' +
      '<span class="stage-eng">' + escapeHtml(val.englishName) + '</span>' +
      '</div>' +
      '<div class="step-breadcrumb">' + breadcrumbHtml + '</div>' +
      '</div>' +
      '<div class="stage-body' + (isMultiComic ? ' is-comic-step' : isInteractive ? ' is-mission-step' : '') + '">' +
      bodyHtml +
      '</div>' +
      '<div class="stage-footer">' +
      '<button type="button" class="btn btn-secondary" data-action="prev-step">← 이전</button>' +
      footerRightHtml +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function renderInteractiveMission(val, isGallery) {
    var mission = val.mission;
    var mType = mission.type;
    var mState = getMissionProgress(val, isGallery);
    var items = mission.items || [];
    var targetIds = getMissionTargetIds(mission);
    var totalTargets = targetIds.length;
    var doneCount = mType === 'sequence' ? mState.pickedOrders.length : mState.doneIds.length;

    var topbarTrackHtml = '';
    var screenBodyHtml = '';
    var guideBadgeText = '';
    var guideMsg = '';

    if (mType === 'sequence') {
      var nextOrder = mState.pickedOrders.length + 1;
      topbarTrackHtml = items
        .map(function (_it, sIdx) {
          var stepNum = sIdx + 1;
          var isDone = mState.pickedOrders.indexOf(stepNum) !== -1;
          var isTarget = !mState.completed && stepNum === nextOrder;
          var cls = 'dibot-step-pill';
          if (isDone) cls += ' is-done';
          else if (isTarget) cls += ' is-target';
          return '<span class="' + cls + ' tabular-nums">' + stepNum + '번' + (isDone ? ' ✓' : '') + '</span>';
        })
        .join('');

      var cardsHtml = items
        .map(function (item) {
          var isPicked = mState.pickedOrders.indexOf(item.order) !== -1;
          var isWrong = mState.wrongId === item.id;
          var btnCls = 'dibot-seq-btn';
          if (isPicked) btnCls += ' is-done';
          if (isWrong) btnCls += ' is-wrong';
          return (
            '<button type="button" class="' + btnCls + '" data-action="pick-mission-step" data-item-id="' + escapeHtml(item.id) + '"' + (isPicked || mState.completed ? ' disabled' : '') + '>' +
            '<span class="dibot-seq-emoji" aria-hidden="true">' + escapeHtml(item.emoji) + '</span>' +
            '<span class="dibot-seq-text">' + escapeHtml(item.text) + '</span>' +
            '<span class="dibot-seq-badge tabular-nums">' + (isPicked ? item.order + '번 ✓' : '누르기') + '</span>' +
            '</button>'
          );
        })
        .join('');

      screenBodyHtml = '<div class="dibot-seq-grid">' + cardsHtml + '</div>';
      guideBadgeText = nextOrder + '번 고르는 중';
      guideMsg =
        nextOrder === 1
          ? '지금 가장 먼저 할 일을 눌러 주세요. (0 / ' + totalTargets + ' 완료)'
          : '다음(' + nextOrder + '번)에 할 일을 눌러 주세요. (' + doneCount + ' / ' + totalTargets + ' 완료)';
    } else if (mType === 'dismiss') {
      topbarTrackHtml =
        '<span class="dibot-step-pill' + (mState.completed ? ' is-done' : ' is-target') + ' tabular-nums">닫은 알림 ' + doneCount + ' / ' + totalTargets + '</span>';

      var notifRowsHtml = items
        .map(function (item) {
          var isDone = mState.doneIds.indexOf(item.id) !== -1;
          var isWrong = mState.wrongId === item.id;
          var btnCls = 'dibot-row-btn';
          if (isDone) btnCls += ' is-dismissed';
          if (isWrong) btnCls += ' is-wrong';
          return (
            '<button type="button" class="' + btnCls + '" data-action="pick-mission-step" data-item-id="' + escapeHtml(item.id) + '"' + (isDone || mState.completed ? ' disabled' : '') + '>' +
            '<span class="dibot-row-emoji" aria-hidden="true">' + escapeHtml(item.emoji) + '</span>' +
            '<span class="dibot-row-main">' +
            '<span class="dibot-row-text">' + escapeHtml(item.text) + '</span>' +
            '</span>' +
            '<span class="dibot-close-x-badge" aria-hidden="true">' + (isDone ? '닫힘 ✓' : '✕') + '</span>' +
            '</button>'
          );
        })
        .join('');

      screenBodyHtml = '<div class="dibot-list">' + notifRowsHtml + '</div>';
      guideBadgeText = doneCount + ' / ' + totalTargets + ' 닫음';
      guideMsg = '공부와 상관없는 알림을 골라 ✕로 닫아 주세요. (남은 ' + (totalTargets - doneCount) + '개)';
    } else if (mType === 'rewrite') {
      topbarTrackHtml =
        '<span class="dibot-step-pill' + (mState.completed ? ' is-done' : ' is-target') + ' tabular-nums">바꾼 말 ' + doneCount + ' / ' + totalTargets + '</span>';

      var chatRowsHtml = items
        .map(function (item, cIdx) {
          var isDone = mState.doneIds.indexOf(item.id) !== -1;
          var isWrong = mState.wrongId === item.id;
          var sideCls = cIdx % 2 === 1 ? ' is-right' : ' is-left';
          var btnCls = 'dibot-row-btn dibot-chat-btn' + sideCls;
          if (isDone) btnCls += ' is-done';
          if (isWrong) btnCls += ' is-wrong';
          var displayEmoji = isDone && item.rewrittenEmoji ? item.rewrittenEmoji : item.emoji;
          var displayText = isDone && item.rewrittenText ? item.rewrittenText : item.text;
          return (
            '<button type="button" class="' + btnCls + '" data-action="pick-mission-step" data-item-id="' + escapeHtml(item.id) + '"' + (isDone || mState.completed ? ' disabled' : '') + '>' +
            '<span class="dibot-row-emoji" aria-hidden="true">' + escapeHtml(displayEmoji) + '</span>' +
            '<span class="dibot-row-main">' +
            (item.sender ? '<span class="dibot-chat-sender">' + escapeHtml(item.sender) + '</span>' : '') +
            '<span class="dibot-row-text">' + escapeHtml(displayText) + '</span>' +
            '</span>' +
            '<span class="dibot-seq-badge">' + (isDone ? '바꿈 ✓' : '누르기') + '</span>' +
            '</button>'
          );
        })
        .join('');

      screenBodyHtml = '<div class="dibot-list is-chat">' + chatRowsHtml + '</div>';
      guideBadgeText = doneCount + ' / ' + totalTargets + ' 바꿈';
      guideMsg = '친구를 속상하게 하는 말풍선을 눌러 바꿔 주세요. (남은 ' + (totalTargets - doneCount) + '개)';
    } else if (mType === 'redact') {
      topbarTrackHtml =
        '<span class="dibot-step-pill' + (mState.completed ? ' is-done' : ' is-target') + ' tabular-nums">가린 정보 ' + doneCount + ' / ' + totalTargets + '</span>';

      var promptRowsHtml = items
        .map(function (item) {
          var isDone = mState.doneIds.indexOf(item.id) !== -1;
          var isWrong = mState.wrongId === item.id;
          var btnCls = 'dibot-row-btn';
          if (isDone) btnCls += ' is-done';
          if (isWrong) btnCls += ' is-wrong';
          var displayEmoji = isDone ? '🔒' : item.emoji;
          var displayText = isDone && item.redactedText ? item.redactedText : item.text;
          return (
            '<button type="button" class="' + btnCls + '" data-action="pick-mission-step" data-item-id="' + escapeHtml(item.id) + '"' + (isDone || mState.completed ? ' disabled' : '') + '>' +
            '<span class="dibot-row-emoji" aria-hidden="true">' + escapeHtml(displayEmoji) + '</span>' +
            '<span class="dibot-row-main">' +
            '<span class="dibot-row-text">' + escapeHtml(displayText) + '</span>' +
            '</span>' +
            '<span class="dibot-seq-badge">' + (isDone ? '가려짐 ✓' : '가리기') + '</span>' +
            '</button>'
          );
        })
        .join('');

      screenBodyHtml =
        '<div class="dibot-prompt-wrap">' +
        '<div class="dibot-prompt-header">' +
        '<span>AI에게 보낼 질문 내용</span>' +
        '<span class="dibot-prompt-send">' + (mState.completed ? '🔒 안전 확인 완료' : '전송 대기 중') + '</span>' +
        '</div>' +
        '<div class="dibot-list is-compact">' + promptRowsHtml + '</div>' +
        '</div>';
      guideBadgeText = doneCount + ' / ' + totalTargets + ' 가림';
      guideMsg = 'AI에 넣으면 안 되는 개인정보와 남의 자료를 눌러 가려 주세요. (남은 ' + (totalTargets - doneCount) + '개)';
    } else if (mType === 'stamp') {
      topbarTrackHtml =
        '<span class="dibot-step-pill' + (mState.completed ? ' is-done' : ' is-target') + ' tabular-nums">출처 스티커 ' + doneCount + ' / ' + totalTargets + '</span>';

      var slideRowsHtml = items
        .map(function (item, sIdx) {
          var isDone = mState.doneIds.indexOf(item.id) !== -1;
          var isWrong = mState.wrongId === item.id;
          var btnCls = 'dibot-slide-card';
          if (isDone) btnCls += ' is-done';
          if (isWrong) btnCls += ' is-wrong';
          return (
            '<button type="button" class="' + btnCls + '" data-action="pick-mission-step" data-item-id="' + escapeHtml(item.id) + '"' + (isDone || mState.completed ? ' disabled' : '') + '>' +
            '<div class="dibot-slide-top">' +
            '<span class="dibot-slide-page tabular-nums">P.' + (sIdx + 1) + '</span>' +
            '<span class="dibot-seq-badge">' + (isDone ? '🏷️ 붙임 ✓' : '🏷️ 붙이기') + '</span>' +
            '</div>' +
            '<div class="dibot-slide-mid">' +
            '<span class="dibot-seq-emoji" aria-hidden="true">' + escapeHtml(item.emoji) + '</span>' +
            '<span class="dibot-slide-text">' + escapeHtml(item.text) + '</span>' +
            '</div>' +
            (isDone && item.stampedText ? '<span class="dibot-slide-sub">🏷️ ' + escapeHtml(item.stampedText) + '</span>' : '') +
            '</button>'
          );
        })
        .join('');

      screenBodyHtml = '<div class="dibot-slide-grid">' + slideRowsHtml + '</div>';
      guideBadgeText = doneCount + ' / ' + totalTargets + ' 붙임';
      guideMsg = 'AI나 바깥에서 가져온 자료를 눌러 출처 스티커를 붙여 주세요. (남은 ' + (totalTargets - doneCount) + '개)';
    }

    var resultHtml = '';
    if (mState.completed) {
      var completeActionHtml = isGallery
        ? '<div class="mission-result-actions">' +
          '<button type="button" class="btn btn-secondary" data-action="retry-gallery-mission">다시 해 보기</button>' +
          '<button type="button" class="btn btn-primary" data-action="open-missions">미션 목록으로</button>' +
          '</div>'
        : '<button type="button" class="btn btn-primary" data-action="next-step">약속 보러 가기</button>';

      resultHtml =
        '<div class="mission-result-box is-complete">' +
        '<div class="mission-result-copy">' +
        '<span class="mission-complete-badge">미션 완료!</span>' +
        '<span class="mission-result-text">' + escapeHtml(mission.takeaway) + '</span>' +
        '</div>' +
        completeActionHtml +
        '</div>';
    } else if (mState.showHint) {
      resultHtml =
        '<div class="mission-result-box is-hint" role="status">' +
        '<div class="mission-result-copy">' +
        '<span class="mission-hint-badge">힌트</span>' +
        '<span class="mission-result-text">' + escapeHtml(mission.hint) + '</span>' +
        '</div>' +
        '</div>';
    } else {
      resultHtml =
        '<div class="mission-result-box" role="status">' +
        '<div class="mission-result-copy">' +
        '<span class="mission-guide-badge tabular-nums">' + escapeHtml(guideBadgeText) + '</span>' +
        '<span class="mission-result-text">' + escapeHtml(guideMsg) + '</span>' +
        '</div>' +
        '</div>';
    }

    return (
      '<div class="mission-seq-layout">' +
      '<div class="mission-head-row">' +
      '<span class="mission-tag">미션</span>' +
      '<h2 class="mission-title">' + escapeHtml(mission.title) + '</h2>' +
      '</div>' +
      '<div class="mission-prompt-group">' +
      '<p class="mission-situation">' + escapeHtml(mission.situation) + '</p>' +
      '<p class="mission-instruction">' + escapeHtml(mission.instruction) + '</p>' +
      '</div>' +
      '<div class="dibot-screen">' +
      '<div class="dibot-topbar">' +
      '<span class="dibot-device-title">' + escapeHtml(mission.deviceTitle || '디벗 작업 화면') + '</span>' +
      '<div class="dibot-steps-track">' + topbarTrackHtml + '</div>' +
      '</div>' +
      screenBodyHtml +
      '</div>' +
      resultHtml +
      '</div>'
    );
  }

  function renderComicsGalleryScreen() {
    var cardsHtml = content.values
      .map(function (val, idx) {
        var panels = getComicPanels(val);
        var thumbUrl = panels.length > 0 && panels[0].imageUrl ? panels[0].imageUrl : '';
        var badge = val.badge || { name: val.name, imageUrl: '' };
        var hasBadgeImg = Boolean(badge.imageUrl && badge.imageUrl.trim() !== '');
        return (
          '<button type="button" class="comic-gallery-card" style="' + getValueColorStyle(val) + '" data-action="watch-gallery-comic" data-index="' + idx + '">' +
          '<div class="locker-interior" aria-hidden="true">' +
          '<div class="locker-interior-glow"></div>' +
          '<div class="locker-interior-badge">' +
          (hasBadgeImg ? '<img src="' + escapeHtml(badge.imageUrl) + '" alt="" />' : '') +
          '</div>' +
          '<span class="locker-enter-label">' + escapeHtml(val.code) + ' 감상 ▶</span>' +
          '</div>' +
          '<div class="comic-gallery-door">' +
          '<div class="comic-gallery-top">' +
          '<span class="comic-gallery-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
          '<span class="comic-gallery-eng">' + escapeHtml(val.englishName) + '</span>' +
          '</div>' +
          '<div class="comic-gallery-thumb">' +
          (thumbUrl ? '<img src="' + escapeHtml(thumbUrl) + '" alt="' + escapeHtml(val.name) + ' 만화 미리보기" />' : '') +
          '</div>' +
          '<div class="comic-gallery-info">' +
          '<span class="comic-gallery-name">' + escapeHtml(val.name) + '</span>' +
          '<span class="comic-gallery-cta">열기 ▶</span>' +
          '</div>' +
          '</div>' +
          '</button>'
        );
      })
      .join('');

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container">' +
      '<div class="frame-box">' +
      '<div class="stage-header">' +
      '<div class="stage-title-group">' +
      '<span class="stage-code">05</span>' +
      '<h1 class="stage-title">만화 모아보기</h1>' +
      '<span class="stage-eng">COMIC GALLERY</span>' +
      '</div>' +
      '<span class="footer-note">학생 진행(배지)에는 영향을 주지 않습니다</span>' +
      '</div>' +
      '<div class="stage-body">' +
      '<div class="comics-gallery-wrap">' +
      '<div class="comics-gallery-grid">' +
      cardsHtml +
      '</div>' +
      renderAiCreditHtml(true, content.comicCreditText || '그림·목소리: 생성형 AI로 제작') +
      '</div>' +
      '</div>' +
      '<div class="stage-footer">' +
      '<button type="button" class="btn btn-secondary" data-action="go-start">← 처음으로</button>' +
      '<span class="footer-note">보고 싶은 가치의 4컷 만화를 선택하세요.</span>' +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function renderComicWatchScreen() {
    var idx = Math.max(0, Math.min(state.galleryValueIndex || 0, content.values.length - 1));
    var val = content.values[idx];

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container" style="' + getValueColorStyle(val) + '">' +
      '<div class="frame-box">' +
      '<div class="stage-header">' +
      '<div class="stage-title-group">' +
      '<span class="stage-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
      '<h1 class="stage-title">' + escapeHtml(val.name) + ' 만화</h1>' +
      '<span class="stage-eng">' + escapeHtml(val.englishName) + '</span>' +
      '</div>' +
      '<span class="footer-note">만화 모아보기 (배지 진행과 무관)</span>' +
      '</div>' +
      '<div class="stage-body is-comic-step">' +
      renderMultiPanelComicStage(val) +
      '</div>' +
      '<div class="stage-footer">' +
      '<button type="button" class="btn btn-secondary" data-action="open-comics">← 만화 목록으로</button>' +
      '<button type="button" class="btn btn-secondary" data-action="go-start">처음으로</button>' +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function getMissionGalleryEmoji(val) {
    if (!val || !val.mission) return '📱';
    if (val.mission.type === 'sequence') return '📝';
    if (val.mission.type === 'dismiss') return '🔔';
    if (val.mission.type === 'rewrite') return '💬';
    if (val.mission.type === 'redact') return '🔒';
    if (val.mission.type === 'stamp') return '🏷️';
    return '📱';
  }

  function renderMissionsGalleryScreen() {
    var cardsHtml = content.values
      .map(function (val, idx) {
        var badge = val.badge || { name: val.name, imageUrl: '' };
        var hasBadgeImg = Boolean(badge.imageUrl && badge.imageUrl.trim() !== '');
        var galleryProg = getMissionProgress(val, true);
        var missionEmoji = getMissionGalleryEmoji(val);
        var missionTitle = (val.mission && val.mission.title) || val.name + ' 미션';
        return (
          '<button type="button" class="comic-gallery-card" style="' + getValueColorStyle(val) + '" data-action="play-gallery-mission" data-index="' + idx + '">' +
          '<div class="locker-interior" aria-hidden="true">' +
          '<div class="locker-interior-glow"></div>' +
          '<div class="locker-interior-badge">' +
          (hasBadgeImg ? '<img src="' + escapeHtml(badge.imageUrl) + '" alt="" />' : '') +
          '</div>' +
          '<span class="locker-enter-label">' + escapeHtml(val.code) + ' 도전 ▶</span>' +
          '</div>' +
          '<div class="comic-gallery-door">' +
          '<div class="comic-gallery-top">' +
          '<span class="comic-gallery-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
          '<span class="comic-gallery-eng">' + escapeHtml(val.englishName) + '</span>' +
          '</div>' +
          '<div class="mission-gallery-preview">' +
          '<span class="mission-gallery-emoji" aria-hidden="true">' + escapeHtml(missionEmoji) + '</span>' +
          '<span class="mission-gallery-title">' + escapeHtml(missionTitle) + '</span>' +
          '</div>' +
          '<div class="comic-gallery-info">' +
          '<span class="comic-gallery-name">' + escapeHtml(val.name) + '</span>' +
          '<span class="comic-gallery-cta">' + (galleryProg.completed ? '완료 ✓' : '도전 ▶') + '</span>' +
          '</div>' +
          '</div>' +
          '</button>'
        );
      })
      .join('');

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container">' +
      '<div class="frame-box">' +
      '<div class="stage-header">' +
      '<div class="stage-title-group">' +
      '<span class="stage-code">05</span>' +
      '<h1 class="stage-title">미션 모아보기</h1>' +
      '<span class="stage-eng">MISSION GALLERY</span>' +
      '</div>' +
      '<span class="footer-note">학생 진행(배지)에는 영향을 주지 않습니다</span>' +
      '</div>' +
      '<div class="stage-body">' +
      '<div class="comics-gallery-wrap">' +
      '<div class="comics-gallery-grid">' +
      cardsHtml +
      '</div>' +
      '</div>' +
      '</div>' +
      '<div class="stage-footer">' +
      '<button type="button" class="btn btn-secondary" data-action="go-start">← 처음으로</button>' +
      '<span class="footer-note">해 보고 싶은 가치의 상황 미션을 선택하세요.</span>' +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function renderMissionPlayScreen() {
    var idx = Math.max(0, Math.min(state.galleryValueIndex || 0, content.values.length - 1));
    var val = content.values[idx];

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container" style="' + getValueColorStyle(val) + '">' +
      '<div class="frame-box">' +
      '<div class="stage-header">' +
      '<div class="stage-title-group">' +
      '<span class="stage-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
      '<h1 class="stage-title">' + escapeHtml(val.name) + ' 미션</h1>' +
      '<span class="stage-eng">' + escapeHtml(val.englishName) + '</span>' +
      '</div>' +
      '<span class="footer-note">미션 모아보기 (배지 진행과 무관)</span>' +
      '</div>' +
      '<div class="stage-body is-mission-step">' +
      renderInteractiveMission(val, true) +
      '</div>' +
      '<div class="stage-footer">' +
      '<button type="button" class="btn btn-secondary" data-action="open-missions">← 미션 목록으로</button>' +
      '<button type="button" class="btn btn-secondary" data-action="go-start">처음으로</button>' +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function renderPledgeScreen() {
    var todayText = formatKoreanDate(new Date());
    var badgesHtml = content.values
      .map(function (val) {
        return renderBadgeBoxHtml(val, isBadgeEarned(val.id), true);
      })
      .join('');

    var promiseRowsHtml = content.values
      .map(function (val) {
        var itemsHtml = val.promises
          .map(function (promiseItem, idx) {
            var pText = getPromiseText(promiseItem);
            return (
              '<div class="pledge-item-line">' +
              '<span class="pledge-item-check" aria-hidden="true">✓</span>' +
              '<span>' +
              (idx + 1) + '. ' + escapeHtml(pText) +
              '</span>' +
              '</div>'
            );
          })
          .join('');

        return (
          '<div class="pledge-value-row" style="' + getValueColorStyle(val) + '">' +
          '<div class="pledge-value-cell">' +
          '<span class="pledge-value-code tabular-nums">' + escapeHtml(val.code) + '</span>' +
          '<span class="pledge-value-name">' + escapeHtml(val.name) + '</span>' +
          '</div>' +
          '<div class="pledge-items-cell">' +
          itemsHtml +
          '</div>' +
          '</div>'
        );
      })
      .join('');

    return (
      renderBackgroundLayer(false) +
      renderScoreboardBar() +
      '<main class="stage-container">' +
      '<div class="frame-box">' +
      '<div class="pledge-card-grid">' +
      /* 좌측: 선수 등록 카드 정보 + 배지 5개 + 입력란 + 서명 */
      '<section class="pledge-left">' +
      '<div class="pledge-head">' +
      renderEmblemHtml(true) +
      '<div class="pledge-head-text">' +
      '<div class="pledge-school">' + escapeHtml(content.schoolName) + ' · TEAM RULE 05</div>' +
      '<h1 class="pledge-title">' + escapeHtml(content.promiseTitle) + ' 다짐서</h1>' +
      '</div>' +
      '</div>' +
      '<div>' +
      '<div class="pledge-badges-row">' +
      badgesHtml +
      '</div>' +
      renderAiCreditHtml(hasAnyAiBadge(), content.badgeCreditText, 'pledge-badge-credit') +
      '</div>' +
      '<div class="pledge-field-group">' +
      '<div class="pledge-label-row"><label for="input-quote">나의 다짐 문구</label></div>' +
      '<input id="input-quote" class="pledge-input" type="text" maxlength="60" value="' + escapeHtml(state.pledgeQuote) + '" placeholder="다짐 문구를 입력하세요" />' +
      '</div>' +
      '<div class="pledge-id-row">' +
      '<div class="pledge-field-group">' +
      '<div class="pledge-label-row"><label for="input-student-id">학번</label></div>' +
      '<input id="input-student-id" class="pledge-input" type="text" maxlength="12" value="' + escapeHtml(state.studentId) + '" placeholder="예: 20315" />' +
      '</div>' +
      '<div class="pledge-field-group">' +
      '<div class="pledge-label-row"><label for="input-student-name">이름</label></div>' +
      '<input id="input-student-name" class="pledge-input" type="text" maxlength="16" value="' + escapeHtml(state.studentName) + '" placeholder="예: 김신원" />' +
      '</div>' +
      '<div class="pledge-field-group">' +
      '<div class="pledge-label-row"><span>작성 날짜</span></div>' +
      '<div class="pledge-date-box tabular-nums">' + escapeHtml(todayText) + '</div>' +
      '</div>' +
      '</div>' +
      '<div class="signature-wrap">' +
      '<div class="pledge-label-row">' +
      '<label for="signature-canvas">서명 (마우스 또는 손가락으로 직접 서명)</label>' +
      '<button type="button" class="btn btn-secondary btn-sm" data-action="clear-signature">서명 지우기</button>' +
      '</div>' +
      '<canvas id="signature-canvas" class="signature-canvas"></canvas>' +
      '</div>' +
      '</section>' +
      /* 우측: 5대 핵심 가치 · 15개 약속 전체 */
      '<section class="pledge-right">' +
      '<div class="pledge-right-header">' +
      '<span>5대 핵심 가치 · 15가지 약속</span>' +
      '<span>' + escapeHtml(content.schoolName) + '</span>' +
      '</div>' +
      '<div class="pledge-promises-table">' +
      promiseRowsHtml +
      '</div>' +
      '</section>' +
      '</div>' +
      '<div class="stage-footer">' +
      '<div style="display:flex;align-items:center;gap:12px;">' +
      '<button type="button" class="btn btn-secondary" data-action="go-start">← 처음으로</button>' +
      '<span id="pledge-status" class="footer-note">' +
      escapeHtml(state.statusMessage || '이름·서명은 서버나 기기에 저장되지 않으며 PNG 내려받기만 수행합니다.') +
      '</span>' +
      '</div>' +
      '<button type="button" class="btn btn-primary" data-action="download-png">PNG로 내려받기</button>' +
      '</div>' +
      '</div>' +
      '</main>'
    );
  }

  function triggerScoreboardCountUp() {
    var el = document.getElementById('scoreboard-countup');
    if (!el) return;
    var target = state.earnedBadges.length;
    var startVal = state.prevEarnedCount;
    var prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced || startVal === target) {
      el.textContent = String(target).padStart(2, '0');
      return;
    }

    window.setTimeout(function () {
      var targetEl = document.getElementById('scoreboard-countup');
      if (targetEl) {
        targetEl.textContent = String(target).padStart(2, '0');
      }
    }, 220);
  }

  function setupSignaturePad() {
    var canvas = document.getElementById('signature-canvas');
    if (!canvas) return;

    var rect = canvas.getBoundingClientRect();
    var dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(300, Math.floor(rect.width * dpr));
    canvas.height = Math.max(76, Math.floor(rect.height * dpr));

    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);

    function redrawSignature() {
      ctx.clearRect(0, 0, rect.width, rect.height);
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      for (var s = 0; s < state.signatureStrokes.length; s++) {
        var stroke = state.signatureStrokes[s];
        if (stroke.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(stroke[0].x * rect.width, stroke[0].y * rect.height);
        for (var p = 1; p < stroke.length; p++) {
          ctx.lineTo(stroke[p].x * rect.width, stroke[p].y * rect.height);
        }
        ctx.stroke();
      }
    }

    redrawSignature();

    var drawing = false;

    function getPoint(ev) {
      var r = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)),
        y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)),
      };
    }

    canvas.addEventListener('pointerdown', function (ev) {
      drawing = true;
      canvas.setPointerCapture(ev.pointerId);
      var pt = getPoint(ev);
      state.signatureStrokes.push([pt, pt]);
      redrawSignature();
      clearStatusMessage();
    });

    canvas.addEventListener('pointermove', function (ev) {
      if (!drawing) return;
      var pt = getPoint(ev);
      var currentStroke = state.signatureStrokes[state.signatureStrokes.length - 1];
      if (currentStroke) {
        currentStroke.push(pt);
        redrawSignature();
      }
    });

    function stopDrawing() {
      drawing = false;
    }

    canvas.addEventListener('pointerup', stopDrawing);
    canvas.addEventListener('pointercancel', stopDrawing);
  }

  function bindPledgeInputs() {
    var quoteInput = document.getElementById('input-quote');
    var idInput = document.getElementById('input-student-id');
    var nameInput = document.getElementById('input-student-name');

    if (quoteInput) {
      quoteInput.addEventListener('input', function (e) {
        state.pledgeQuote = e.target.value;
      });
    }
    if (idInput) {
      idInput.addEventListener('input', function (e) {
        state.studentId = e.target.value;
        clearStatusMessage();
      });
    }
    if (nameInput) {
      nameInput.addEventListener('input', function (e) {
        state.studentName = e.target.value;
        clearStatusMessage();
      });
    }
  }

  function clearStatusMessage() {
    if (!state.statusMessage) return;
    state.statusMessage = '';
    var el = document.getElementById('pledge-status');
    if (el) {
      el.textContent = '이름·서명은 서버나 기기에 저장되지 않으며 PNG 내려받기만 수행합니다.';
      el.style.color = '#52525b';
    }
  }

  function setStatusMessage(msg, isError) {
    state.statusMessage = msg;
    var el = document.getElementById('pledge-status');
    if (el) {
      el.textContent = msg;
      el.style.color = isError ? '#1D4ED8' : '#141414';
    }
  }

  function wrapCanvasText(ctx, text, maxWidth) {
    var chars = String(text || '').split('');
    var lines = [];
    var currentLine = '';

    for (var i = 0; i < chars.length; i++) {
      var testLine = currentLine + chars[i];
      if (ctx.measureText(testLine).width > maxWidth && currentLine.length > 0) {
        lines.push(currentLine);
        currentLine = chars[i];
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine) {
      lines.push(currentLine);
    }
    return lines;
  }

  function loadOptionalImage(url) {
    return new Promise(function (resolve) {
      if (!url || url.trim() === '') {
        resolve(null);
        return;
      }
      var img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = function () {
        resolve(img);
      };
      img.onerror = function () {
        resolve(null);
      };
      img.src = url;
    });
  }

  function exportPledgeCardPng() {
    var studentId = state.studentId.trim();
    var studentName = state.studentName.trim();

    if (!studentId || !studentName) {
      setStatusMessage('학번과 이름을 모두 입력한 뒤 PNG로 내려받으세요.', true);
      return;
    }

    if (state.signatureStrokes.length === 0) {
      setStatusMessage('서명 칸에 직접 서명한 뒤 PNG로 내려받으세요.', true);
      return;
    }

    var emblemPromise = loadOptionalImage(
      content.schoolEmblem && content.schoolEmblem.imageUrl
    );
    var badgeImgPromises = content.values.map(function (v) {
      return loadOptionalImage(v.badge && v.badge.imageUrl);
    });

    var fontReady = document.fonts ? document.fonts.ready : Promise.resolve();

    Promise.all([fontReady, emblemPromise].concat(badgeImgPromises)).then(function (results) {
      var emblemImg = results[1];
      var badgeImgs = results.slice(2);

      var W = 1920;
      var H = 1080;
      var canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      var ctx = canvas.getContext('2d');
      var fontFamily =
        '"Pretendard Variable", "Pretendard", "Apple SD Gothic Neo", "Malgun Gothic", sans-serif';

      // 바탕
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, W, H);

      // 외곽 스위스 격자 프레임
      var pad = 48;
      var cardW = W - pad * 2;
      var cardH = H - pad * 2;
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 4;
      ctx.strokeRect(pad, pad, cardW, cardH);

      // 좌우 2분할 (좌측 42% / 우측 58%)
      var leftW = Math.round(cardW * 0.42);
      var splitX = pad + leftW;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(splitX, pad);
      ctx.lineTo(splitX, pad + cardH);
      ctx.stroke();

      // ---------------- 좌측: 선수 등록 카드 영역 ----------------
      var lx = pad + 40;
      var ly = pad + 40;
      var lw = leftW - 80;

      // 교표 자리 (96x96)
      var embSize = 96;
      ctx.fillStyle = emblemImg ? '#FFFFFF' : '#E4E4E7';
      ctx.fillRect(lx, ly, embSize, embSize);
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 2;
      ctx.strokeRect(lx, ly, embSize, embSize);

      if (emblemImg) {
        ctx.drawImage(emblemImg, lx + 6, ly + 6, embSize - 12, embSize - 12);
      } else {
        ctx.fillStyle = '#52525B';
        ctx.font = '800 18px ' + fontFamily;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(content.schoolEmblem.label || '교표 자리', lx + embSize / 2, ly + embSize / 2);
      }

      // 학교명 & 다짐서 제목
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#1D4ED8';
      ctx.font = '800 22px ' + fontFamily;
      ctx.fillText(content.schoolName + ' · TEAM RULE 05', lx + embSize + 24, ly + 8);

      ctx.fillStyle = '#141414';
      ctx.font = '900 34px ' + fontFamily;
      ctx.fillText(content.promiseTitle + ' 다짐서', lx + embSize + 24, ly + 44);

      // 헤더 구분선
      var curY = ly + embSize + 24;
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(lx, curY);
      ctx.lineTo(lx + lw, curY);
      ctx.stroke();

      // 배지 5개 행
      curY += 20;
      ctx.fillStyle = '#52525B';
      ctx.font = '800 17px ' + fontFamily;
      ctx.fillText('획득 배지 (' + String(state.earnedBadges.length).padStart(2, '0') + ' / 05)', lx, curY);
      curY += 28;

      var gap = 12;
      var badgeW = (lw - gap * 4) / 5;
      var badgeH = 114;

      for (var b = 0; b < content.values.length; b++) {
        var val = content.values[b];
        var earned = isBadgeEarned(val.id);
        var valAccent = val.keyColor || '#1D4ED8';
        var valText = val.keyTextColor || valAccent;
        var bx = lx + b * (badgeW + gap);

        ctx.save();
        ctx.fillStyle = earned ? '#F8FAFC' : '#E4E4E7';
        ctx.fillRect(bx, curY, badgeW, badgeH);
        ctx.strokeStyle = earned ? valAccent : '#71717A';
        ctx.lineWidth = earned ? 3 : 2;
        ctx.strokeRect(bx, curY, badgeW, badgeH);

        if (badgeImgs[b]) {
          if (!earned) {
            ctx.filter = 'grayscale(100%)';
          }
          ctx.drawImage(badgeImgs[b], bx + badgeW / 2 - 25, curY + 8, 50, 50);
          ctx.filter = 'none';
        }

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = earned ? '#141414' : '#52525B';
        ctx.font = '800 18px ' + fontFamily;
        ctx.fillText(
          val.badge.name || val.name,
          bx + badgeW / 2,
          badgeImgs[b] ? curY + 75 : curY + 42
        );

        ctx.fillStyle = earned ? valText : '#71717A';
        ctx.font = '800 14px ' + fontFamily;
        ctx.fillText(
          earned ? 'CLEAR' : '미획득',
          bx + badgeW / 2,
          badgeImgs[b] ? curY + 97 : curY + 78
        );
        ctx.restore();
      }

      if (hasAnyAiBadge()) {
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#71717A';
        ctx.font = '600 14px ' + fontFamily;
        ctx.fillText(content.badgeCreditText || '배지 그림: 생성형 AI로 제작', lx + lw, curY + badgeH + 8);
      }

      // 다짐 문구 박스
      curY += badgeH + 34;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#141414';
      ctx.font = '800 17px ' + fontFamily;
      ctx.fillText('나의 다짐 문구', lx, curY);
      curY += 28;

      var quoteBoxH = 104;
      ctx.fillStyle = '#F4F4F5';
      ctx.fillRect(lx, curY, lw, quoteBoxH);
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 2;
      ctx.strokeRect(lx, curY, lw, quoteBoxH);

      ctx.fillStyle = '#141414';
      ctx.font = '800 22px ' + fontFamily;
      var quoteLines = wrapCanvasText(ctx, state.pledgeQuote || content.defaultPledgeQuote, lw - 36);
      for (var ql = 0; ql < Math.min(2, quoteLines.length); ql++) {
        ctx.fillText(quoteLines[ql], lx + 18, curY + 20 + ql * 34);
      }

      // 학번 · 이름 · 날짜 행
      curY += quoteBoxH + 26;
      var infoW = (lw - 24) / 3;
      var infoFields = [
        { label: '학번', value: studentId },
        { label: '이름', value: studentName },
        { label: '작성 날짜', value: formatKoreanDate(new Date()) },
      ];

      for (var f = 0; f < infoFields.length; f++) {
        var fx = lx + f * (infoW + 12);
        ctx.fillStyle = '#52525B';
        ctx.font = '800 16px ' + fontFamily;
        ctx.fillText(infoFields[f].label, fx, curY);

        ctx.strokeStyle = '#141414';
        ctx.lineWidth = 2;
        ctx.strokeRect(fx, curY + 26, infoW, 56);

        ctx.fillStyle = '#141414';
        ctx.font = '800 22px ' + fontFamily;
        ctx.fillText(infoFields[f].value, fx + 14, curY + 41);
      }

      // 서명 칸
      curY += 108;
      ctx.fillStyle = '#52525B';
      ctx.font = '800 16px ' + fontFamily;
      ctx.fillText('서명', lx, curY);

      var sigY = curY + 26;
      var sigH = pad + cardH - 40 - sigY;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(lx, sigY, lw, sigH);
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 2;
      ctx.strokeRect(lx, sigY, lw, sigH);

      // 서명 획 그리기
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (var s = 0; s < state.signatureStrokes.length; s++) {
        var st = state.signatureStrokes[s];
        if (st.length === 0) continue;
        ctx.beginPath();
        ctx.moveTo(lx + st[0].x * lw, sigY + st[0].y * sigH);
        for (var pt = 1; pt < st.length; pt++) {
          ctx.lineTo(lx + st[pt].x * lw, sigY + st[pt].y * sigH);
        }
        ctx.stroke();
      }

      // ---------------- 우측: 5대 핵심 가치 · 15가지 약속 ----------------
      var rx = splitX;
      var rw = pad + cardW - splitX;
      var headerH = 68;

      ctx.fillStyle = '#141414';
      ctx.fillRect(rx, pad, rw, headerH);

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '800 22px ' + fontFamily;
      ctx.textBaseline = 'middle';
      ctx.fillText('5대 핵심 가치 · 15가지 약속', rx + 32, pad + headerH / 2);

      ctx.textAlign = 'right';
      ctx.fillText(content.schoolName, rx + rw - 32, pad + headerH / 2);

      var tableY = pad + headerH;
      var footerH = 44;
      var tableH = cardH - headerH - footerH;
      var rowH = tableH / 5;
      var labelColW = 190;

      for (var vIdx = 0; vIdx < content.values.length; vIdx++) {
        var v = content.values[vIdx];
        var ry = tableY + vIdx * rowH;

        // 가치명 셀 배경
        ctx.fillStyle = '#F4F4F5';
        ctx.fillRect(rx, ry, labelColW, rowH);

        // 행 경계선
        ctx.strokeStyle = '#141414';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(rx, ry + rowH);
        ctx.lineTo(rx + rw, ry + rowH);
        ctx.stroke();

        // 열 경계선
        ctx.beginPath();
        ctx.moveTo(rx + labelColW, ry);
        ctx.lineTo(rx + labelColW, ry + rowH);
        ctx.stroke();

        // 가치 번호 & 이름
        var vTextColor = v.keyTextColor || v.keyColor || '#1D4ED8';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = vTextColor;
        ctx.font = '900 18px ' + fontFamily;
        ctx.fillText(v.code, rx + 26, ry + 28);

        ctx.fillStyle = '#141414';
        ctx.font = '900 28px ' + fontFamily;
        ctx.fillText(v.name, rx + 26, ry + 56);

        // 3개 약속 출력 (다짐서에는 출처 표기 없이 문장만 출력)
        var promiseAreaX = rx + labelColW + 26;
        var promiseMaxW = rw - labelColW - 52;
        for (var pIdx = 0; pIdx < v.promises.length; pIdx++) {
          var py = ry + 16 + pIdx * 52;
          var pItem = v.promises[pIdx];
          var pText = getPromiseText(pItem);
          var fullPromiseStr = (pIdx + 1) + '. ' + pText;

          ctx.fillStyle = vTextColor;
          ctx.font = '900 18px ' + fontFamily;
          ctx.fillText('✓', promiseAreaX, py);

          ctx.fillStyle = '#141414';
          ctx.font = '600 17px ' + fontFamily;
          var pLines = wrapCanvasText(ctx, fullPromiseStr, promiseMaxW - 28);
          ctx.fillText(pLines[0] || '', promiseAreaX + 24, py);
          if (pLines[1]) {
            ctx.fillText(pLines[1], promiseAreaX + 24, py + 21);
          }
        }
      }

      // 우측 하단 근거 표기
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#52525B';
      ctx.font = '600 15px ' + fontFamily;
      ctx.fillText(content.guidelineNotice, rx + 28, pad + cardH - footerH / 2);

      // PNG 파일 다운로드
      var safeId = studentId.replace(/[^a-zA-Z0-9가-힣_-]/g, '');
      var safeName = studentName.replace(/[^a-zA-Z0-9가-힣_-]/g, '');
      var fileName = content.schoolName + '_AI에듀테크_다짐서_' + safeId + '_' + safeName + '.png';

      var link = document.createElement('a');
      link.download = fileName;
      link.href = canvas.toDataURL('image/png');
      link.click();

      setStatusMessage('다짐서 PNG 이미지를 내려받았습니다.', false);
    });
  }

  function stopComicPlayback() {
    if (comicTimerId !== null) {
      window.clearTimeout(comicTimerId);
      comicTimerId = null;
    }
    if (comicRafId !== null) {
      window.cancelAnimationFrame(comicRafId);
      comicRafId = null;
    }
    if (comicAudioEl) {
      comicAudioEl.onended = null;
      comicAudioEl.onerror = null;
      try {
        comicAudioEl.pause();
      } catch (err) {
        // 무시
      }
    }
  }

  function updateComicProgressBar(pct) {
    var clamped = Math.max(0, Math.min(100, pct));
    var fillEl = document.getElementById('comic-progress-fill');
    if (fillEl) {
      fillEl.style.width = clamped.toFixed(2) + '%';
      var trackEl = fillEl.parentElement;
      if (trackEl) {
        trackEl.setAttribute('aria-valuenow', String(Math.round(clamped)));
      }
    }
  }

  function isComicPlaybackActive() {
    return (
      (state.screen === 'value' && state.step === 'comic' && state.comicReady) ||
      (state.screen === 'comic-watch' && state.comicReady)
    );
  }

  function getActiveComicValue() {
    if (state.screen === 'comic-watch') {
      return content.values[state.galleryValueIndex || 0];
    }
    return content.values[state.valueIndex];
  }

  function startComicPlayback() {
    if (!state.comicReady) return;
    var val = getActiveComicValue();
    var panels = getComicPanels(val);
    if (panels.length === 0) return;

    for (var i = 0; i < panels.length; i++) {
      if (panels[i].imageUrl) {
        var preloadImg = new Image();
        preloadImg.src = panels[i].imageUrl;
      }
    }

    var fallbackDuration = (val.comic && val.comic.durationMs) || 3000;
    var total = panels.length;
    var currentCut = Math.max(0, Math.min(state.comicCutIndex, total - 1));
    var panel = panels[currentCut];
    var cutAudioUrl = panel && panel.audioUrl && panel.audioUrl.trim() !== '' ? panel.audioUrl : '';
    var shouldPlayAudio = Boolean(state.soundEnabled && cutAudioUrl && comicAudioEl);

    function advanceAfterCut() {
      if (!isComicPlaybackActive()) return;
      if (state.comicCutIndex < total - 1) {
        state.comicCutIndex += 1;
        render();
      } else if (state.screen === 'comic-watch') {
        state.comicReady = false;
        state.comicCutIndex = 0;
        state.screen = 'comics';
        render();
      } else {
        var activeSteps = getActiveSteps(val);
        var pos = activeSteps.indexOf('comic');
        state.comicReady = false;
        state.step = activeSteps[pos + 1] || 'explain';
        render();
      }
    }

    function runFallbackTimer(waitMs) {
      stopComicPlayback();
      comicStartTime = Date.now();

      function updateFallbackBar() {
        if (!isComicPlaybackActive()) return;
        var elapsed = Math.min(waitMs, Date.now() - comicStartTime);
        var cutProgress = elapsed / waitMs;
        updateComicProgressBar(((currentCut + cutProgress) / total) * 100);
        if (elapsed < waitMs) {
          comicRafId = window.requestAnimationFrame(updateFallbackBar);
        }
      }

      comicRafId = window.requestAnimationFrame(updateFallbackBar);
      comicTimerId = window.setTimeout(advanceAfterCut, waitMs);
    }

    if (shouldPlayAudio) {
      comicStartTime = Date.now();
      var audioFinished = false;

      function updateAudioBar() {
        if (!isComicPlaybackActive() || audioFinished) return;
        var elapsedMs = Date.now() - comicStartTime;
        var targetMs =
          comicAudioEl && isFinite(comicAudioEl.duration) && comicAudioEl.duration > 0
            ? Math.max(fallbackDuration, comicAudioEl.duration * 1000)
            : fallbackDuration;
        var cutProgress = Math.min(0.98, elapsedMs / targetMs);
        updateComicProgressBar(((currentCut + cutProgress) / total) * 100);
        comicRafId = window.requestAnimationFrame(updateAudioBar);
      }

      comicAudioEl.onended = function () {
        if (audioFinished) return;
        audioFinished = true;
        var elapsedMs = Date.now() - comicStartTime;
        var waitAfterAudio = Math.max(250, fallbackDuration - elapsedMs);
        updateComicProgressBar(((currentCut + 1) / total) * 100);
        comicTimerId = window.setTimeout(advanceAfterCut, waitAfterAudio);
      };

      comicAudioEl.onerror = function () {
        if (audioFinished) return;
        audioFinished = true;
        runFallbackTimer(fallbackDuration);
      };

      comicAudioEl.src = cutAudioUrl;
      try {
        comicAudioEl.currentTime = 0;
      } catch (e) {
        // 일부 브라우저에서는 메타데이터 로드 전 currentTime 설정을 무시할 수 있음
      }

      comicRafId = window.requestAnimationFrame(updateAudioBar);
      var playResult = comicAudioEl.play();
      if (playResult && typeof playResult.catch === 'function') {
        playResult.catch(function () {
          if (!audioFinished && isComicPlaybackActive()) {
            audioFinished = true;
            runFallbackTimer(fallbackDuration);
          }
        });
      }
    } else {
      runFallbackTimer(fallbackDuration);
    }
  }

  function goToValue(index, stepOverride) {
    var val = content.values[index];
    var steps = getActiveSteps(val);
    state.screen = 'value';
    state.valueIndex = index;
    state.step = stepOverride && steps.indexOf(stepOverride) !== -1 ? stepOverride : steps[0];
    if (state.step === 'comic') {
      state.comicCutIndex = 0;
      state.comicReady = false;
    }
    state.statusMessage = '';
    render();
  }

  function handleNextStep() {
    var val = content.values[state.valueIndex];
    var steps = getActiveSteps(val);
    var pos = steps.indexOf(state.step);

    if (state.step === 'comic' && getComicPanels(val).length > 0) {
      return;
    }

    if (state.step === 'mission' && isInteractiveMission(val)) {
      if (!getMissionProgress(val, false).completed) return;
    }

    if (state.step === 'promises') {
      if (!isAllPromisesChecked(val)) return;
      state.prevEarnedCount = state.earnedBadges.length;
      if (!isBadgeEarned(val.id)) {
        state.earnedBadges.push(val.id);
      }
      state.step = 'badge';
      render();
      return;
    }

    if (pos < steps.length - 1) {
      state.step = steps[pos + 1];
      render();
      return;
    }

    if (state.valueIndex < content.values.length - 1) {
      goToValue(state.valueIndex + 1);
    } else {
      state.screen = 'pledge';
      state.statusMessage = '';
      render();
    }
  }

  function handlePrevStep() {
    var val = content.values[state.valueIndex];
    var steps = getActiveSteps(val);
    var pos = steps.indexOf(state.step);

    if (pos > 0) {
      state.step = steps[pos - 1];
      if (state.step === 'comic') {
        state.comicCutIndex = 0;
        state.comicReady = false;
      }
      render();
      return;
    }

    if (state.valueIndex > 0) {
      var prevVal = content.values[state.valueIndex - 1];
      var prevSteps = getActiveSteps(prevVal);
      goToValue(state.valueIndex - 1, prevSteps[prevSteps.length - 1]);
    } else {
      state.screen = 'start';
      render();
    }
  }

  function clearLockerOpenTimer() {
    if (lockerOpenTimerId !== null) {
      window.clearTimeout(lockerOpenTimerId);
      lockerOpenTimerId = null;
    }
  }

  function openLockerAndEnter(idx, onEnter) {
    if (lockerOpenTimerId !== null) return;
    var prefersReduced =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var lockerEl =
      appRoot && typeof appRoot.querySelector === 'function'
        ? appRoot.querySelector(
            '.locker-cabinet[data-index="' + idx + '"], .comic-gallery-card[data-index="' + idx + '"]'
          )
        : null;

    if (!lockerEl || prefersReduced) {
      onEnter();
      return;
    }

    lockerEl.classList.add('is-opening');
    lockerOpenTimerId = window.setTimeout(function () {
      lockerOpenTimerId = null;
      onEnter();
    }, 460);
  }

  function handleActionClick(e) {
    var target = e.target.closest('[data-action]');
    if (!target) return;

    var action = target.getAttribute('data-action');

    if (action === 'toggle-sound') {
      state.soundEnabled = !state.soundEnabled;
      render();
    } else if (action === 'start-comic-sound') {
      state.soundEnabled = true;
      state.comicReady = true;
      state.comicCutIndex = 0;
      render();
    } else if (action === 'start-comic-muted') {
      state.soundEnabled = false;
      state.comicReady = true;
      state.comicCutIndex = 0;
      render();
    } else if (action === 'start-flow') {
      openLockerAndEnter(0, function () {
        goToValue(0);
      });
    } else if (action === 'continue-flow') {
      var nextIdx = Math.min(getNextUnlockedIndex(), content.values.length - 1);
      openLockerAndEnter(nextIdx, function () {
        goToValue(nextIdx);
      });
    } else if (action === 'reset-all') {
      clearLockerOpenTimer();
      state.screen = 'start';
      state.valueIndex = 0;
      state.step = 'explain';
      state.comicCutIndex = 0;
      state.comicReady = false;
      state.checkedPromises = {};
      state.missionChoices = {};
      state.missionProgress = {};
      state.galleryMissionProgress = {};
      state.earnedBadges = [];
      state.prevEarnedCount = 0;
      state.studentId = '';
      state.studentName = '';
      state.pledgeQuote = content.defaultPledgeQuote || '';
      state.signatureStrokes = [];
      state.statusMessage = '';
      render();
    } else if (action === 'open-missions') {
      clearLockerOpenTimer();
      state.screen = 'missions';
      render();
    } else if (action === 'play-gallery-mission') {
      var mIdx = parseInt(target.getAttribute('data-index'), 10);
      if (!isNaN(mIdx) && mIdx >= 0 && mIdx < content.values.length) {
        openLockerAndEnter(mIdx, function () {
          var gVal = content.values[mIdx];
          if (gVal && state.galleryMissionProgress[gVal.id] && state.galleryMissionProgress[gVal.id].completed) {
            state.galleryMissionProgress[gVal.id] = createEmptyMissionProgress();
          }
          state.galleryValueIndex = mIdx;
          state.screen = 'mission-play';
          render();
        });
      }
    } else if (action === 'retry-gallery-mission') {
      var retryVal = content.values[state.galleryValueIndex || 0];
      if (retryVal) {
        state.galleryMissionProgress[retryVal.id] = createEmptyMissionProgress();
        render();
      }
    } else if (action === 'open-comics') {
      clearLockerOpenTimer();
      state.screen = 'comics';
      state.comicReady = false;
      state.comicCutIndex = 0;
      render();
    } else if (action === 'watch-gallery-comic') {
      var gIdx = parseInt(target.getAttribute('data-index'), 10);
      if (!isNaN(gIdx) && gIdx >= 0 && gIdx < content.values.length) {
        openLockerAndEnter(gIdx, function () {
          state.galleryValueIndex = gIdx;
          state.screen = 'comic-watch';
          state.comicReady = false;
          state.comicCutIndex = 0;
          render();
        });
      }
    } else if (action === 'go-start') {
      clearLockerOpenTimer();
      state.screen = 'start';
      state.comicReady = false;
      render();
    } else if (action === 'go-pledge') {
      clearLockerOpenTimer();
      state.screen = 'pledge';
      state.statusMessage = '';
      render();
    } else if (action === 'jump-value') {
      var idx = parseInt(target.getAttribute('data-index'), 10);
      if (!isNaN(idx) && idx <= getNextUnlockedIndex()) {
        if (state.screen === 'value' && state.valueIndex === idx) {
          return;
        }
        if (state.screen === 'start') {
          openLockerAndEnter(idx, function () {
            goToValue(idx);
          });
        } else {
          goToValue(idx);
        }
      }
    } else if (action === 'toggle-promise') {
      var pid = target.getAttribute('data-pid');
      if (pid) {
        state.checkedPromises[pid] = !state.checkedPromises[pid];
        render();
      }
    } else if (action === 'pick-mission-step') {
      var itemId = target.getAttribute('data-item-id');
      var isGalleryMission = state.screen === 'mission-play';
      var activeVal = isGalleryMission
        ? content.values[state.galleryValueIndex || 0]
        : content.values[state.valueIndex];
      if (!isInteractiveMission(activeVal)) return;
      var mProg = getMissionProgress(activeVal, isGalleryMission);
      if (mProg.completed) return;
      var mType = activeVal.mission.type;
      var itemsList = activeVal.mission.items || [];
      var clickedItem = null;
      for (var k = 0; k < itemsList.length; k++) {
        if (itemsList[k].id === itemId) {
          clickedItem = itemsList[k];
          break;
        }
      }
      if (!clickedItem) return;

      var isCorrectPick = false;
      if (mType === 'sequence') {
        if (mProg.pickedOrders.indexOf(clickedItem.order) !== -1) return;
        isCorrectPick = clickedItem.order === mProg.pickedOrders.length + 1;
        if (isCorrectPick) {
          mProg.pickedOrders.push(clickedItem.order);
          if (mProg.pickedOrders.length === itemsList.length) {
            mProg.completed = true;
          }
        }
      } else {
        if (mProg.doneIds.indexOf(clickedItem.id) !== -1) return;
        isCorrectPick = Boolean(
          (mType === 'dismiss' && clickedItem.shouldDismiss) ||
            (mType === 'rewrite' && clickedItem.needsRewrite) ||
            (mType === 'redact' && clickedItem.needsRedact) ||
            (mType === 'stamp' && clickedItem.needsStamp)
        );
        if (isCorrectPick) {
          mProg.doneIds.push(clickedItem.id);
          if (mProg.doneIds.length === getMissionTargetIds(activeVal.mission).length) {
            mProg.completed = true;
          }
        }
      }

      if (isCorrectPick) {
        mProg.wrongId = '';
        mProg.showHint = false;
        render();
      } else {
        mProg.wrongId = clickedItem.id;
        mProg.showHint = true;
        render();
        window.setTimeout(function () {
          if (mProg.wrongId === clickedItem.id) {
            mProg.wrongId = '';
          }
          if (appRoot && typeof appRoot.querySelector === 'function') {
            var wrongEl = appRoot.querySelector('.is-wrong[data-item-id="' + clickedItem.id + '"]');
            if (wrongEl) wrongEl.classList.remove('is-wrong');
          }
        }, 380);
      }
    } else if (action === 'select-mission') {
      var choiceIdx = parseInt(target.getAttribute('data-choice'), 10);
      var currentVal = content.values[state.valueIndex];
      if (!isNaN(choiceIdx) && currentVal) {
        state.missionChoices[currentVal.id] = choiceIdx;
        render();
      }
    } else if (action === 'next-step') {
      handleNextStep();
    } else if (action === 'prev-step') {
      handlePrevStep();
    } else if (action === 'clear-signature') {
      state.signatureStrokes = [];
      setupSignaturePad();
    } else if (action === 'download-png') {
      exportPledgeCardPng();
    }
  }

  function render() {
    if (!appRoot) return;
    stopComicPlayback();

    if (state.screen === 'start') {
      appRoot.innerHTML = renderStartScreen();
    } else if (state.screen === 'comics') {
      appRoot.innerHTML = renderComicsGalleryScreen();
    } else if (state.screen === 'comic-watch') {
      appRoot.innerHTML = renderComicWatchScreen();
      if (getComicPanels(getActiveComicValue()).length > 0) {
        startComicPlayback();
      }
    } else if (state.screen === 'missions') {
      appRoot.innerHTML = renderMissionsGalleryScreen();
    } else if (state.screen === 'mission-play') {
      appRoot.innerHTML = renderMissionPlayScreen();
    } else if (state.screen === 'value') {
      appRoot.innerHTML = renderValueScreen();
      if (state.step === 'comic' && getComicPanels(content.values[state.valueIndex]).length > 0) {
        startComicPlayback();
      } else if (state.step === 'badge') {
        triggerScoreboardCountUp();
      }
    } else if (state.screen === 'pledge') {
      appRoot.innerHTML = renderPledgeScreen();
      bindPledgeInputs();
      setupSignaturePad();
    }
  }

  appRoot.addEventListener('click', handleActionClick);
  render();
})();
