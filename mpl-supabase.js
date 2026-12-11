(function () {
  var cfg = window.MPL_SUPABASE_CONFIG;
  var client = window.supabase && cfg && cfg.url && cfg.anonKey
    ? window.supabase.createClient(cfg.url, cfg.anonKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      })
    : null;
  var activeRole = null;
  var loginAccounts = {
    organizer: { username: "MPL_AUCTION", email: "mpl-auction-organizer@example.com" },
    scorer: { username: "MAKALI", email: "mpl-auction-scorer@example.com" }
  };
  var applying = false;
  var dirty = false;
  var pushing = false;
  var lastVersion = -1;
  var lastData = null;
  var pushTimer = null;
  var initialized = false;
  var keys = ["p", "sel", "pu", "ic", "tm", "ow", "ac", "fx", "mn", "nt", "hs", "sc", "ov", "mb"];

  function messageOf(error) {
    return error && error.message ? error.message : "The shared database request failed.";
  }

  function setStatus(state) {
    var status = document.getElementById("sst");
    if (status) {
      status.textContent = state === "err"
        ? "● Shared database not reachable - working on this device, will retry"
        : state === "pending"
          ? "● Connecting to the shared database..."
          : "● Live: shared database connected";
    }
  }

  function setRoles(value) {
    activeRole = value;
    window.ORG = value === "organizer";
    window.SCLOG = value === "scorer";
    if (typeof window.render === "function") window.render();
  }

  function currentData() {
    return window.syncData();
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function isEmpty(data) {
    return !data || Object.keys(data).length === 0;
  }

  function saveLocally() {
    applying = true;
    try {
      window.save();
      window.render();
    } finally {
      applying = false;
    }
  }

  function applyRemote(data, version) {
    keys.forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(data, key)) {
        window.applyKey(key, data[key]);
      }
    });
    saveLocally();
    lastData = clone(currentData());
    lastVersion = Number(version) || 0;
    dirty = false;
    setStatus("ok");
  }

  function readState(forRole) {
    if (!client) return Promise.reject(new Error("Supabase client or project configuration is unavailable."));
    var rpc = forRole === "organizer"
      ? "get_organizer_auction_state"
      : forRole === "scorer"
        ? "get_scorer_auction_state"
        : "get_public_auction_state";
    return client.rpc(rpc).then(function (result) {
      if (result.error) throw result.error;
      if (!result.data || typeof result.data !== "object") {
        throw new Error("Supabase returned an invalid auction state.");
      }
      return result.data;
    });
  }

  function pullState() {
    if (!client || dirty || pushing) return Promise.resolve(false);
    setStatus("pending");
    return readState(activeRole).then(function (remote) {
      var remoteData = remote.data || {};
      var version = Number(remote.version) || 0;
      if (version === 0 && isEmpty(remoteData)) {
        if (activeRole === "organizer") {
          var local = currentData();
          lastData = {};
          dirty = true;
          return pushState(local).then(function () {
            initialized = true;
            return true;
          });
        }
        lastVersion = 0;
        lastData = {};
        setStatus("ok");
        return true;
      }
      if (version !== lastVersion || !initialized) applyRemote(remoteData, version);
      else setStatus("ok");
      initialized = true;
      return true;
    }).catch(function (error) {
      setStatus("err");
      throw error;
    });
  }

  function changedData(now) {
    var changes = {};
    keys.forEach(function (key) {
      if (!lastData || JSON.stringify(now[key]) !== JSON.stringify(lastData[key])) {
        changes[key] = now[key];
      }
    });
    return changes;
  }

  function pushState(snapshot) {
    if (!client || !activeRole) return Promise.reject(new Error("Sign-in is required to save shared auction changes."));
    if (pushing) {
      dirty = true;
      return Promise.resolve(false);
    }
    var now = snapshot || currentData();
    var changes = changedData(now);
    if (activeRole === "scorer") {
      var restricted = Object.keys(changes).filter(function (key) {
        return key !== "fx" && key !== "sc";
      });
      if (restricted.length) {
        return Promise.reject(new Error("Scoring accounts can only save match schedules and scores. Sign in as the organiser to edit auction data."));
      }
    }
    if (Object.keys(changes).length === 0) {
      dirty = false;
      return Promise.resolve(true);
    }
    pushing = true;
    setStatus("pending");
    var mergeRpc = activeRole === "organizer"
      ? "merge_organizer_auction_state"
      : "merge_scorer_auction_state";
    return client.rpc(mergeRpc, { changes: changes }).then(function (result) {
      if (result.error) throw result.error;
      lastVersion = Number(result.data) || lastVersion + 1;
      lastData = clone(now);
      dirty = JSON.stringify(currentData()) !== JSON.stringify(now);
      setStatus("ok");
      return true;
    }).catch(function (error) {
      setStatus("err");
      throw error;
    }).then(function (result) {
      pushing = false;
      if (dirty) schedulePush();
      return result;
    }, function (error) {
      pushing = false;
      dirty = true;
      schedulePush(3000);
      throw error;
    });
  }

  function schedulePush(delay) {
    if (!activeRole || applying) return;
    dirty = true;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(function () {
      pushState().catch(function (error) {
        var msg = document.getElementById("svm");
        if (msg) msg.textContent = "Shared save failed: " + messageOf(error);
      });
    }, typeof delay === "number" ? delay : 500);
  }

  function login(role) {
    var userField = document.getElementById(role === "scorer" ? "slu" : "alu");
    var passField = document.getElementById(role === "scorer" ? "slp" : "alp");
    var message = document.getElementById(role === "scorer" ? "slm" : "alm");
    var username = userField.value.trim().toUpperCase();
    var password = passField.value;
    var account = loginAccounts[role];
    message.textContent = "";
    if (!client) {
      message.textContent = "Supabase is not configured or its client library did not load.";
      return;
    }
    if (!account || username !== account.username) {
      message.textContent = role === "organizer"
        ? "Enter the organiser user name."
        : "Enter the scorer user name.";
      return;
    }
    client.auth.signInWithPassword({ email: account.email, password: password }).then(function (result) {
      if (result.error) throw result.error;
      passField.value = "";
      userField.value = "";
      document.getElementById(role === "scorer" ? "slus" : "alus").checked = false;
      userField.type = "password";
      return authorize(result.data.session, message, role);
    }).catch(function (error) {
      message.textContent = messageOf(error);
    });
  }

  function authorize(session, message, expectedRole) {
    if (!session) {
      setRoles(null);
      return pullState();
    }
    setStatus("pending");
    return client.rpc("get_auction_role").then(function (result) {
      if (result.error) throw result.error;
      var accountRole = result.data;
      if (accountRole !== "organizer" && accountRole !== "scorer") {
        throw new Error("This Supabase account has no auction role. Run the updated schema and create the matching account.");
      }
      if (expectedRole && accountRole !== expectedRole) {
        throw new Error("This account is not enabled for this login. Use the matching Auction or Score & Schedule credentials.");
      }
      return readState(accountRole).then(function (remote) {
        setRoles(accountRole);
        if (message) message.textContent = "";
        try {
          sessionStorage.removeItem("mpl_org");
          sessionStorage.removeItem("mpl_sc");
        } catch (e) {}
        if (Number(remote.version) === 0 && isEmpty(remote.data)) {
          if (accountRole !== "organizer") {
            lastData = {};
            lastVersion = 0;
            initialized = true;
            setStatus("ok");
            return true;
          }
          lastData = {};
          lastVersion = 0;
          dirty = true;
          return pushState(currentData()).then(function () {
            initialized = true;
            return true;
          });
        }
        applyRemote(remote.data || {}, remote.version);
        initialized = true;
        return true;
      });
    }).catch(function (error) {
      setRoles(null);
      if (/access required/i.test(messageOf(error))) {
        if (message) message.textContent = "This Supabase account is not authorized for that role. Check the Supabase role allowlists.";
        return pullState();
      }
      if (message) message.textContent = messageOf(error);
      setStatus("err");
      throw error;
    });
  }

  function handleSession(session) {
    if (!session) {
      setRoles(null);
      return pullState().catch(function () {});
    }
    return authorize(session).catch(function () {});
  }

  function reauthenticate(password) {
    if (!client || !activeRole) return Promise.reject(new Error("Sign-in is required."));
    return client.auth.getSession().then(function (result) {
      if (result.error) throw result.error;
      var user = result.data.session && result.data.session.user;
      if (!user || !user.email) throw new Error("The current Supabase session has no email address.");
      return client.auth.signInWithPassword({ email: user.email, password: password });
    }).then(function (result) {
      if (result.error) throw result.error;
      return true;
    });
  }

  function logout() {
    if (!client) return;
    client.auth.signOut().then(function (result) {
      if (result.error) throw result.error;
      setRoles(null);
      document.getElementById("pw").classList.add("hide");
      document.getElementById("alu").value = "";
      document.getElementById("alp").value = "";
      document.getElementById("slu").value = "";
      document.getElementById("slp").value = "";
      if (typeof window.go === "function") window.go("p");
      pullState().catch(function (error) {
        setStatus("err");
        window.toast("Shared data could not be refreshed: " + messageOf(error));
      });
      window.toast("You are logged out.");
    }).catch(function (error) {
      window.toast("Logout failed: " + messageOf(error));
    });
  }

  function addPlayers(rows) {
    var role = document.getElementById("rl").value;
    var seen = {};
    var valid = [];
    var errors = [];
    var nameBefore = document.getElementById("nn").value;
    var aadhaarBefore = document.getElementById("na").value;
    var bulkBefore = document.getElementById("ta").value;

    if (!role) {
      document.getElementById("msg").textContent = "Select the player type (Batsman, Bowler or All Rounder) first.";
      return false;
    }
    if (!client) {
      document.getElementById("msg").textContent = "Supabase is unavailable. Player was not added to the shared database.";
      return false;
    }
    window.S.players.forEach(function (player) {
      if (player.aadhar) seen[player.aadhar] = true;
    });
    rows.forEach(function (row, index) {
      var name = row[0].trim().replace(/[|\n]/g, " ");
      var raw = row[1];
      if (!name) { errors.push("Row " + (index + 1) + ": name is empty"); return; }
      if (!window.okName(name)) { errors.push(name + ": the name must be letters only (no numbers) with at least 3 letters"); return; }
      if (/[^\d\s-]/.test(raw)) { errors.push(name + ": Aadhar must contain digits only"); return; }
      var digits = raw.replace(/\D/g, "");
      if (digits.length !== 12) { errors.push(name + ": Aadhar must be exactly 12 digits (got " + digits.length + ")"); return; }
      if (seen[digits]) { errors.push(name + ": duplicate Aadhar " + window.fa(digits)); return; }
      seen[digits] = true;
      valid.push({ name: name, aadhaar: digits, role: role });
    });

    var msg = document.getElementById("msg");
    msg.className = "";
    if (!valid.length) {
      msg.textContent = errors.length ? errors.slice(0, 10).join("\n") : "No players to add.";
      return false;
    }
    msg.textContent = "Submitting player(s) to the shared database...";
    var successes = 0;
    var queue = Promise.resolve();
    valid.forEach(function (player) {
      queue = queue.then(function () {
        return client.rpc("submit_public_auction_player", {
          player_name: player.name,
          player_aadhaar: player.aadhaar,
          player_role: player.role
        }).then(function (result) {
          if (result.error) throw result.error;
          successes++;
        }).catch(function (error) {
          errors.push(player.name + ": " + messageOf(error));
        });
      });
    });
    queue.then(function () {
      return pullState().catch(function (error) {
        throw new Error("Player submission succeeded, but shared data could not be refreshed: " + messageOf(error));
      });
    }).then(function () {
      msg.className = errors.length ? "" : "ok";
      msg.textContent = (successes ? "Added " + successes + " player(s)." : "") +
        (errors.length ? (successes ? "\n" : "") + "Not added (" + errors.length + "):\n" +
          errors.slice(0, 10).join("\n") + (errors.length > 10 ? "\n...and " + (errors.length - 10) + " more" : "") : "");
      if (!errors.length) {
        if (document.getElementById("nn").value === nameBefore &&
            document.getElementById("na").value === aadhaarBefore) {
          document.getElementById("nn").value = "";
          document.getElementById("na").value = "";
          document.getElementById("nah").textContent = "";
        }
        if (document.getElementById("ta").value === bulkBefore) document.getElementById("ta").value = "";
      }
    }).catch(function (error) {
      msg.textContent = messageOf(error);
    });
    return false;
  }

  window.MPLSupabase = {
    authenticated: function () { return !!activeRole; },
    login: login,
    logout: logout,
    reauthenticate: reauthenticate
  };
  window.syncSoon = schedulePush;
  window.syncPush = pushState;
  window.syncPull = function () { return pullState().catch(function (error) { setStatus("err"); return false; }); };
  window.setSync = setStatus;
  window.addMany = addPlayers;

  document.getElementById("dbu").value = cfg && cfg.url ? cfg.url : "";
  document.getElementById("dbu").readOnly = true;
  document.getElementById("dbc").onclick = function () {
    setStatus("pending");
    pullState().then(function () {
      document.getElementById("dbm").textContent = "Connected to the configured Supabase project.";
    }).catch(function (error) {
      document.getElementById("dbm").textContent = "Connection failed: " + messageOf(error);
    });
  };
  document.getElementById("alu").placeholder = "MPL_AUCTION";
  document.getElementById("slu").placeholder = "MAKALI";

  if (!client) {
    setStatus("err");
    document.getElementById("dbm").textContent = "Supabase client or project configuration is unavailable.";
    document.getElementById("alm").textContent = "Supabase client or project configuration is unavailable.";
    document.getElementById("slm").textContent = "Supabase client or project configuration is unavailable.";
    return;
  }

  setStatus("pending");
  client.auth.getSession().then(function (result) {
    if (result.error) throw result.error;
    if (result.data.session) return authorize(result.data.session);
    return pullState();
  }).then(function () {
    initialized = true;
  }).catch(function (error) {
    setStatus("err");
    document.getElementById("dbm").textContent = "Connection failed: " + messageOf(error);
  });
  client.auth.onAuthStateChange(function (event, session) {
    if (event === "SIGNED_OUT" || event === "TOKEN_REFRESHED") {
      setTimeout(function () { handleSession(session); }, 0);
    }
  });
  window.setInterval(function () {
    if (!document.hidden) window.syncPull();
  }, 5000);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) window.syncPull();
  });
})();
