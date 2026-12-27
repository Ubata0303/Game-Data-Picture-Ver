// ============================================================
// Firebase チーム認証ゲート (auth.js)
// ------------------------------------------------------------
// 【仕組み】
// - アプリ起動時（store.js の createStore 内）に呼び出され、
//   未ログインの場合は全画面のチームログイン画面を表示します。
// - 一度ログインすればブラウザに認証状態が記憶（LOCAL 永続化）されるため、
//   試合当日に毎回パスワードを入力する必要はありません。
// - Firebase コンソール側で Authentication（メール/パスワード）を有効化し、
//   チーム用アカウントを登録して利用します。
// ============================================================
(function () {
  const STYLE_ID = 'fdl-auth-style';
  const OVERLAY_ID = 'fdl-auth-overlay';

  function injectAuthStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${OVERLAY_ID} {
        position: fixed;
        inset: 0;
        z-index: 99999;
        background: #0f172a;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.25rem;
        font-family: -apple-system, BlinkMacSystemFont, "Hiragino Sans", "Yu Gothic", sans-serif;
      }
      .fdl-auth-card {
        width: 100%;
        max-width: 380px;
        background: #ffffff;
        color: #0f172a;
        border-radius: 14px;
        padding: 1.75rem 1.5rem;
        box-shadow: 0 20px 45px rgba(0, 0, 0, 0.35);
      }
      .fdl-auth-title {
        margin: 0 0 0.35rem;
        font-size: 1.25rem;
        font-weight: 700;
        text-align: center;
      }
      .fdl-auth-sub {
        margin: 0 0 1.25rem;
        font-size: 0.85rem;
        color: #475569;
        text-align: center;
      }
      .fdl-auth-field {
        margin-bottom: 0.9rem;
      }
      .fdl-auth-field label {
        display: block;
        font-size: 0.8rem;
        font-weight: 600;
        color: #334155;
        margin-bottom: 0.3rem;
      }
      .fdl-auth-field input {
        width: 100%;
        box-sizing: border-box;
        padding: 0.65rem 0.75rem;
        font-size: 1rem;
        border: 1px solid #cbd5e1;
        border-radius: 8px;
        background: #f8fafc;
        color: #0f172a;
      }
      .fdl-auth-field input:focus {
        outline: none;
        border-color: #2563eb;
        background: #ffffff;
      }
      .fdl-auth-error {
        min-height: 1.2em;
        margin: 0.25rem 0 0.85rem;
        font-size: 0.82rem;
        color: #dc2626;
        font-weight: 600;
      }
      .fdl-auth-btn {
        width: 100%;
        padding: 0.75rem;
        font-size: 1rem;
        font-weight: 700;
        color: #ffffff;
        background: #2563eb;
        border: none;
        border-radius: 8px;
        cursor: pointer;
      }
      .fdl-auth-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      .fdl-auth-note {
        margin: 1rem 0 0;
        font-size: 0.75rem;
        color: #64748b;
        text-align: center;
        line-height: 1.45;
      }
    `;
    document.head.appendChild(style);
  }

  function formatAuthError(err) {
    const code = (err && err.code) || '';
    switch (code) {
      case 'auth/invalid-email':
        return 'メールアドレスの形式が正しくありません。';
      case 'auth/user-disabled':
        return 'このアカウントは無効化されています。';
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-credential':
        return 'メールアドレスまたはパスワードが正しくありません。';
      case 'auth/too-many-requests':
        return '試行回数が多すぎます。しばらく待ってから再度お試しください。';
      case 'auth/network-request-failed':
        return 'ネットワークエラーです。通信環境を確認してください。';
      case 'auth/operation-not-allowed':
        return 'Firebase コンソールでメール/パスワード認証が有効化されていません。';
      default:
        return 'ログインに失敗しました（' + (code || '不明なエラー') + '）';
    }
  }

  function attachLogoutButton(auth) {
    if (document.getElementById('fdlLogoutBtn')) return;
    const targetBar =
      document.querySelector('header.topbar .topbar-right') ||
      document.querySelector('header.topbar');
    if (!targetBar) return;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'fdlLogoutBtn';
    btn.textContent = 'ログアウト';
    btn.title = 'チームアカウントからログアウト';
    btn.style.cssText =
      'background: transparent; color: inherit; border: 1px solid rgba(255,255,255,0.35); ' +
      'border-radius: 6px; padding: 0.25rem 0.55rem; font-size: 0.75rem; cursor: pointer; white-space: nowrap;';
    btn.addEventListener('click', async () => {
      if (!confirm('ログアウトしますか？（次回アクセス時に再度ログインが必要になります）')) return;
      try {
        await auth.signOut();
      } catch (e) {
        console.error('ログアウトエラー:', e);
      }
      location.reload();
    });
    targetBar.appendChild(btn);
  }

  function showLoginOverlay(auth, onSuccess) {
    injectAuthStyles();
    let overlay = document.getElementById(OVERLAY_ID);
    if (overlay) overlay.remove();

    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    overlay.innerHTML = `
      <div class="fdl-auth-card" role="dialog" aria-modal="true" aria-labelledby="fdlAuthTitle">
        <h2 class="fdl-auth-title" id="fdlAuthTitle">Football Data Live</h2>
        <p class="fdl-auth-sub">チーム専用ログイン</p>
        <form id="fdlAuthForm" autocomplete="on">
          <div class="fdl-auth-field">
            <label for="fdlAuthEmail">メールアドレス</label>
            <input id="fdlAuthEmail" type="email" inputmode="email" autocomplete="username" required placeholder="team@example.com">
          </div>
          <div class="fdl-auth-field">
            <label for="fdlAuthPassword">パスワード</label>
            <input id="fdlAuthPassword" type="password" autocomplete="current-password" required placeholder="パスワードを入力">
          </div>
          <div id="fdlAuthError" class="fdl-auth-error" role="alert"></div>
          <button type="submit" id="fdlAuthSubmit" class="fdl-auth-btn">ログイン</button>
        </form>
        <p class="fdl-auth-note">一度ログインすると端末に記憶され、<br>次回以降は自動で開けます。</p>
      </div>
    `;
    document.body.appendChild(overlay);

    const form = overlay.querySelector('#fdlAuthForm');
    const emailInput = overlay.querySelector('#fdlAuthEmail');
    const passInput = overlay.querySelector('#fdlAuthPassword');
    const errEl = overlay.querySelector('#fdlAuthError');
    const submitBtn = overlay.querySelector('#fdlAuthSubmit');

    setTimeout(() => emailInput.focus(), 50);

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      errEl.textContent = '';
      submitBtn.disabled = true;
      submitBtn.textContent = '確認中...';
      try {
        const cred = await auth.signInWithEmailAndPassword(
          emailInput.value.trim(),
          passInput.value
        );
        overlay.remove();
        onSuccess(cred.user);
      } catch (err) {
        console.warn('ログイン失敗:', err);
        errEl.textContent = formatAuthError(err);
        submitBtn.disabled = false;
        submitBtn.textContent = 'ログイン';
        passInput.select();
      }
    });
  }

  window.ensureFirebaseAuth = async function (cfg) {
    if (!cfg || !cfg.apiKey || !cfg.projectId) return null;
    if (typeof firebase === 'undefined' || typeof firebase.auth !== 'function') {
      console.warn('Firebase Auth SDK が読み込まれていません。認証をスキップします。');
      return null;
    }

    if (!firebase.apps.length) {
      firebase.initializeApp(cfg);
    }
    const auth = firebase.auth();

    // 端末にログイン状態を永続化（試合当日の再入力を不要にする）
    try {
      await auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL);
    } catch (e) {
      console.warn('Auth 永続化設定の警告:', e);
    }

    return new Promise((resolve) => {
      const unsubscribe = auth.onAuthStateChanged((user) => {
        unsubscribe();
        if (user) {
          attachLogoutButton(auth);
          resolve(user);
        } else {
          showLoginOverlay(auth, (signedInUser) => {
            attachLogoutButton(auth);
            resolve(signedInUser);
          });
        }
      });
    });
  };
})();
