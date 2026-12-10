/* ══════════════════════════════════════════════════════════════
   OKOK BANKING SYSTEM × REALISTIC ATM ORCHESTRATION
   Bridge, Audio, Keypad Alignment & Event Dispatcher
   ══════════════════════════════════════════════════════════════ */

$(document).ready(function () {
  // ─── Safe Audio Wrapper (Prevents Autoplay/Codec Policy Aborts) ───
  const OriginalAudio = window.Audio;
  window.Audio = function (src) {
    try {
      const audio = new OriginalAudio(src);
      const origPlay = audio.play;
      audio.play = function () {
        try {
          const p = origPlay.apply(this, arguments);
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
          return p;
        } catch (e) {
          return Promise.resolve();
        }
      };
      return audio;
    } catch (e) {
      return { play: () => Promise.resolve(), pause: () => {}, volume: 1 };
    }
  };

  // ─── Howler Sound System ───
  const clickSound = new Howl({ src: ['assets/sounds/click.ogg'], volume: 0.35 });
  const insertSound = new Howl({ src: ['assets/sounds/insert.ogg'], volume: 0.45 });
  const moneySound = new Howl({ src: ['assets/sounds/money.ogg'], volume: 0.55 });
  const okokPopup = new Howl({ src: ['popup.mp3', 'assets/okok/popup.mp3'], volume: 0.25 });
  const okokPopupReverse = new Howl({ src: ['popupreverse.mp3', 'assets/okok/popupreverse.mp3'], volume: 0.25 });
  const okokCorrect = new Howl({ src: ['correct.mp3', 'assets/okok/correct.mp3'], volume: 0.35 });
  const okokWrong = new Howl({ src: ['wrong.mp3', 'assets/okok/wrong.mp3'], volume: 0.35 });

  // ─── State Machine ───
  const state = {
    playerName: 'Arthur James',
    playerSex: '0',
    playerBankMoney: 1500000,
    walletMoney: 5000,
    iban: 'OK182716',
    pin: '1234',
    identifier: 'char1:101',
    isInSociety: false,
    graphDays: [1500, 3200, 800, 4100, 2500, 5600, 3800],
    graph_values: [0, 0, 0, 0, 0, 0, 0, 45000, 12500, 32500],
    db: [
      {
        type: 'deposit',
        receiver_name: 'Bank Account',
        sender_name: 'Arthur James',
        date: '20 Oct 19:30',
        value: 57000,
        receiver_identifier: 'char1:101',
        sender_identifier: 'char1:101',
      },
      {
        type: 'withdraw',
        receiver_name: 'Cash',
        sender_name: 'Arthur James',
        date: '19 Oct 14:15',
        value: 7000,
        receiver_identifier: 'char1:101',
        sender_identifier: 'char1:101',
      },
      {
        type: 'transfer',
        receiver_name: 'Arthur James',
        sender_name: 'Michael Townley',
        date: '18 Oct 11:00',
        value: 12750,
        receiver_identifier: 'char1:101',
        sender_identifier: 'char2:202',
      },
    ],
    ibanCharNum: 8,
    ibanCost: 500,
    ibanPrefix: 'OK',
    pinCost: 250,
    pinCharNum: 4,
  };

  let cardInserted = false;
  let enteredPin = '';
  let isInside = false;

  function getFormattedDate() {
    const now = new Date();
    const day = now.getDate();
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const hours = String(now.getHours()).padStart(2, '0');
    const mins = String(now.getMinutes()).padStart(2, '0');
    return `${day} ${months[now.getMonth()]} ${hours}:${mins}`;
  }

  // ─── Screen View Routing ───
  function switchView(viewId) {
    $('.screen-view').removeClass('active');
    $(`#${viewId}`).addClass('active');
  }

  // ─── Reset to Initial Insert Card View ───
  function resetToInsertCard() {
    cardInserted = false;
    isInside = false;
    enteredPin = '';

    if (typeof selectedWindow !== 'undefined') {
      window.selectedWindow = 'none';
    }

    $('#code').hide();
    $('#code h1').text('');
    $('#screen-dots .dot').removeClass('active correct wrong');
    $('#screen-pin-feedback').text('');
    $('#okok-scale-wrapper').hide();

    // Card in ready position outside slot
    $('#card').removeClass('card-anim').css({ bottom: '-160px' }).show();
    switchView('view-insert-card');
  }

  // ─── Close ATM ───
  function closeATM() {
    okokPopupReverse.play();
    $('#wrapper').fadeOut(200, function () {
      resetToInsertCard();
    });
    if (window.parent && window.parent !== window) {
      window.parent.postMessage({ action: 'close' }, '*');
    }
  }

  // ─── Trigger Card Insertion ───
  function triggerCardInsert() {
    if (cardInserted || isInside) return;
    cardInserted = true;

    insertSound.play();
    $('#card').addClass('card-anim');

    // As card reaches slot, it disappears into machine
    setTimeout(function () {
      $('#card').fadeOut(150);
    }, 550);

    // Transition to PIN Pad
    setTimeout(function () {
      switchView('view-screen-pin');
      enteredPin = '';
      $('#code h1').text('');
      $('#screen-dots .dot').removeClass('active correct wrong');
      $('#screen-pin-feedback').text('');
      $('#code').fadeIn(200);
    }, 700);
  }

  // ─── Card Insertion Triggers ───
  $('#view-insert-card').on('click', triggerCardInsert);
  $('#card').on('click', triggerCardInsert);
  $('#card-button').on('click', triggerCardInsert);
  $('#cardflash').on('click', triggerCardInsert);

  // ─── PIN Input Handler ───
  function handleDigitInput(digit) {
    if (!cardInserted || isInside) return;
    if (enteredPin.length >= 4) return;

    clickSound.play();
    enteredPin += digit;

    // Update mechanical keypad display
    $('#code h1').text('•'.repeat(enteredPin.length));

    // Update on-screen dots
    $(`#sdot-${enteredPin.length}`).addClass('active');

    // Automatically complete when 4 digits are entered
    if (enteredPin.length === 4) {
      setTimeout(validateAndProceedToBank, 200);
    }
  }

  function handleBackspace() {
    if (!cardInserted || isInside || enteredPin.length === 0) return;
    clickSound.play();
    $(`#sdot-${enteredPin.length}`).removeClass('active correct wrong');
    enteredPin = enteredPin.slice(0, -1);
    $('#code h1').text('•'.repeat(enteredPin.length));
  }

  function handleCancel() {
    okokPopupReverse.play();
    // Card slides back out
    $('#code').fadeOut(150);
    $('#card').css('bottom', '375px').show();
    setTimeout(function () {
      $('#card').removeClass('card-anim');
      setTimeout(resetToInsertCard, 700);
    }, 50);
  }

  // ─── Proceed to Okok Banking Dashboard with Real PIN Validation ───
  function validateAndProceedToBank() {
    if (isInside) return;

    const targetPin = String(state.pin || '1234');
    if (enteredPin === targetPin) {
      isInside = true;
      okokCorrect.play();
      $('#screen-dots .dot').addClass('correct');
      $('#screen-pin-feedback').text('تم التحقق بنجاح • ACCESS GRANTED').css('color', '#2ecc71');

      setTimeout(function () {
        $('#code').fadeOut(200);
        $('.screen-view').removeClass('active');
        $('#okok-scale-wrapper').fadeIn(200);

        openOkokDashboard();
      }, 400);
    } else {
      okokWrong.play();
      $('#screen-dots .dot').addClass('wrong');
      $('#screen-pin-feedback').text('رمز سري خاطئ! • INVALID PIN').css('color', '#e74c3c');

      setTimeout(function () {
        enteredPin = '';
        $('#code h1').text('');
        $('#screen-dots .dot').removeClass('active correct wrong');
        $('#screen-pin-feedback').text('');
      }, 1000);
    }
  }

  function openOkokDashboard() {
    if (typeof selectedWindow !== 'undefined') {
      window.selectedWindow = 'bankmenu';
    }

    const avatar =
      state.playerSex === '0'
        ? '<img src="avatar_male.png" class="avatar">'
        : '<img src="avatar_female.png" class="avatar">';

    // Populate Okok Header & Sidebar
    $('#menu').html(`
      <div class="col-md-2 d-flex flex-column" style="border-right: 1px solid rgba(62, 63, 75); width: 177px;">
        <img src="logo.png" class="logo">
        <hr>
        <span class="sidebar-title">Personal</span>
        <div id="sidebar"></div>
        <p class="sidebar-item mt-auto logout"><i class="fas fa-sign-out-alt"></i> <span class="ms-1">Logout</span></p>
      </div>
      <div class="col-md-10" style="width: 82%; display: flex; flex-direction: column;">
        <div class="d-flex justify-content-between align-items-center">
          <span class="selected-page" style="margin-left: 15px;"><span id="page-title">Overview</span></span>
          <div>
            <span class="username align-middle">
              <span id="playerName">${state.playerName}</span> <span id="avatar">${avatar}</span>
            </span>
            <div style="font-size: 14px; margin-top: -12px; font-weight: 500; position: absolute; right: 7.2%;">
              <span>Wallet: <span id="wallet_money">${state.walletMoney.toLocaleString()}</span> EUR</span>
            </div>
          </div>
        </div>
        <hr>
        <div class="row" id="page_info"></div>
      </div>
    `);

    $('#menu').show();
    $('.main_card').show();

    // Trigger Okok's native overview_page_function
    const eventData = {
      data: {
        action: 'bankmenu',
        playerName: state.playerName,
        playerSex: state.playerSex,
        playerBankMoney: state.playerBankMoney,
        walletMoney: state.walletMoney,
        iban: state.iban,
        isInSociety: state.isInSociety,
        db: state.db,
        identifier: state.identifier,
        graph_values: state.graph_values,
        graphDays: state.graphDays,
      },
    };

    if (typeof overview_page_function === 'function') {
      try {
        overview_page_function(eventData);
      } catch (err) {
        console.warn('overview_page_function fallback warning:', err);
      }
    }
  }

  // ─── Keypad Event Listeners ───
  $('#b1').on('click', () => handleDigitInput('1'));
  $('#b2').on('click', () => handleDigitInput('2'));
  $('#b3').on('click', () => handleDigitInput('3'));
  $('#b4').on('click', () => handleDigitInput('4'));
  $('#b5').on('click', () => handleDigitInput('5'));
  $('#b6').on('click', () => handleDigitInput('6'));
  $('#b7').on('click', () => handleDigitInput('7'));
  $('#b8').on('click', () => handleDigitInput('8'));
  $('#b9').on('click', () => handleDigitInput('9'));
  $('#b0').on('click', () => handleDigitInput('0'));

  $('#cancel').on('click', handleCancel);
  $('#wrong').on('click', handleBackspace);
  $('#done').on('click', () => {
    if (cardInserted && !isInside && enteredPin.length > 0) {
      validateAndProceedToBank();
    }
  });

  // Physical Keyboard listener
  $(document).on('keydown', function (e) {
    if (e.key === 'Escape') {
      closeATM();
      return;
    }

    if ($('#view-screen-pin').hasClass('active')) {
      if (e.key >= '0' && e.key <= '9') {
        handleDigitInput(e.key);
      } else if (e.key === 'Backspace') {
        handleBackspace();
      } else if (e.key === 'Enter') {
        validateAndProceedToBank();
      }
    }
  });

  $('#atm-close-btn').on('click', closeATM);

  // ─── Modal Backdrop Relocation ───
  $(document).on('show.bs.modal', '.modal', function () {
    setTimeout(function () {
      $('.modal-backdrop').appendTo('#okok-scale-wrapper');
    }, 10);
  });

  // ─── Intercept Okok Banking $.post ───
  const originalPost = $.post;
  $.post = function (url, data, callback) {
    if (typeof url === 'string' && url.includes('okokBanking')) {
      let payload = data;
      if (typeof data === 'string') {
        try {
          payload = JSON.parse(data);
        } catch (err) {
          payload = {};
        }
      }

      handleOkokAction(payload);
      if (typeof callback === 'function') callback();
      return Promise.resolve();
    }
    return originalPost.apply(this, arguments);
  };

  // ─── Handle Okok Banking Actions ───
  function handleOkokAction(payload) {
    const action = payload.action;

    switch (action) {
      case 'overview_page':
        openOkokDashboard();
        break;

      case 'transactions_page':
        if (typeof window.postMessage === 'function') {
          window.postMessage(
            {
              action: 'transactions_page',
              db: state.db,
              identifier: state.identifier,
              graph_values: state.graph_values,
              isInSociety: state.isInSociety,
            },
            '*'
          );
        }
        break;

      case 'settings_page':
        if (typeof window.postMessage === 'function') {
          window.postMessage(
            {
              action: 'settings_page',
              iban: state.iban,
              ibanCost: state.ibanCost,
              pinCost: state.pinCost,
              ibanPrefix: state.ibanPrefix,
              ibanCharNum: state.ibanCharNum,
              pinCharNum: state.pinCharNum,
              isInSociety: state.isInSociety,
            },
            '*'
          );
        }
        break;

      case 'deposit': {
        const val = Number(payload.value || 0);
        if (val <= 0) return;
        if (val > state.walletMoney) {
          okokWrong.play();
          return;
        }

        state.walletMoney -= val;
        state.playerBankMoney += val;

        state.db.unshift({
          type: 'deposit',
          receiver_name: 'Bank Account',
          sender_name: state.playerName,
          date: getFormattedDate(),
          value: val,
          receiver_identifier: state.identifier,
          sender_identifier: state.identifier,
        });

        // Update live DOM
        $('#playerBankMoney').html(state.playerBankMoney.toLocaleString());
        $('#wallet_money').html(state.walletMoney.toLocaleString());

        // Close modal
        const depEl = document.getElementById('depositModal');
        const depInst = bootstrap.Modal.getInstance(depEl);
        if (depInst) depInst.hide();

        okokPopup.play();

        // Notify parent
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              action: 'bankTransaction',
              type: 'deposit',
              amount: val,
              bank: state.playerBankMoney,
              cash: state.walletMoney,
            },
            '*'
          );
        }
        break;
      }

      case 'withdraw': {
        const val = Number(payload.value || 0);
        if (val <= 0) return;
        if (val > state.playerBankMoney) {
          okokWrong.play();
          return;
        }

        state.playerBankMoney -= val;
        state.walletMoney += val;

        state.db.unshift({
          type: 'withdraw',
          receiver_name: 'Cash',
          sender_name: state.playerName,
          date: getFormattedDate(),
          value: val,
          receiver_identifier: state.identifier,
          sender_identifier: state.identifier,
        });

        // Update live DOM
        $('#playerBankMoney').html(state.playerBankMoney.toLocaleString());
        $('#wallet_money').html(state.walletMoney.toLocaleString());

        // Close modal
        const withEl = document.getElementById('withdrawModal');
        const withInst = bootstrap.Modal.getInstance(withEl);
        if (withInst) withInst.hide();

        // Cash & Receipt Dispense
        moneySound.play();
        $('#money').stop(true, true).fadeIn(200);
        $('#receipt').stop(true, true).fadeIn(200);

        setTimeout(function () {
          $('#money').fadeOut(500);
          $('#receipt').fadeOut(500);
        }, 3500);

        // Notify parent
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              action: 'bankTransaction',
              type: 'withdraw',
              amount: val,
              bank: state.playerBankMoney,
              cash: state.walletMoney,
            },
            '*'
          );
        }
        break;
      }

      case 'transfer': {
        const val = Number(payload.value || 0);
        const targetIban = payload.iban || 'OK-TRANSFER';
        if (val <= 0 || val > state.playerBankMoney) {
          okokWrong.play();
          return;
        }

        state.playerBankMoney -= val;

        state.db.unshift({
          type: 'transfer',
          receiver_name: `IBAN ${targetIban}`,
          sender_name: state.playerName,
          date: getFormattedDate(),
          value: val,
          receiver_identifier: targetIban,
          sender_identifier: state.identifier,
        });

        // Update live DOM
        $('#playerBankMoney').html(state.playerBankMoney.toLocaleString());
        $('#wallet_money').html(state.walletMoney.toLocaleString());

        // Close modal
        const trEl = document.getElementById('transferModal');
        const trInst = bootstrap.Modal.getInstance(trEl);
        if (trInst) trInst.hide();

        okokPopup.play();

        // Notify parent
        if (window.parent && window.parent !== window) {
          window.parent.postMessage(
            {
              action: 'bankTransaction',
              type: 'transfer',
              amount: val,
              recipientIban: targetIban,
              bank: state.playerBankMoney,
              cash: state.walletMoney,
            },
            '*'
          );
        }
        break;
      }

      case 'change_iban':
        if (payload.iban) {
          state.iban = String(payload.iban).toUpperCase();
          $('#playerIBAN').html(state.iban);
          okokPopup.play();
        }
        break;

      case 'change_pin':
        if (payload.pin) {
          state.pin = String(payload.pin);
          okokPopup.play();
          if (window.parent && window.parent !== window) {
            window.parent.postMessage(
              {
                action: 'changePin',
                pin: state.pin,
                citizenId: state.identifier ? state.identifier.replace('char1:', '') : '',
              },
              '*'
            );
          }
        }
        break;

      case 'close':
        // Card ejects smoothly
        okokPopupReverse.play();
        $('#card').css('bottom', '375px').show();
        setTimeout(function () {
          $('#card').removeClass('card-anim');
          setTimeout(resetToInsertCard, 700);
        }, 50);
        break;
    }
  }

  // ─── Listen for Parent React Messages ───
  window.addEventListener('message', function (e) {
    if (!e.data) return;

    if (e.data.action === 'openATM' || e.data.action === 'open') {
      if (e.data.characterName || e.data.playerName) {
        state.playerName = e.data.characterName || e.data.playerName;
      }
      if (e.data.bank !== undefined) state.playerBankMoney = Number(e.data.bank);
      if (e.data.cash !== undefined) state.walletMoney = Number(e.data.cash);
      if (e.data.citizenId) {
        state.identifier = `char1:${e.data.citizenId}`;
        state.iban = `OK${e.data.citizenId}`;
      }
      if (e.data.iban) state.iban = e.data.iban;
      if (e.data.pin) state.pin = String(e.data.pin);

      $('#wrapper').fadeIn(200);
      resetToInsertCard();
    } else if (e.data.action === 'closeATM') {
      closeATM();
    }
  });

  // Automatically show wrapper
  $('#wrapper').show();
  resetToInsertCard();

  if (window.parent && window.parent !== window) {
    window.parent.postMessage({ action: 'atmReady' }, '*');
  }
});
