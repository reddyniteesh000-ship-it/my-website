
const SUPABASE_URL = "https://ykvsuvpaymgftfhbanif.supabase.co";
const SUPABASE_KEY = "sb_publishable_5_s9FX8u6hah5GTTjKcggA_X2r6RLVo";

const db = window.supabase.createClient(
  SUPABASE_URL,
  SUPABASE_KEY
);

let currentUser = null;
let currentRoom = null;
let currentRole = null;
let currentPlayer = null;
let roomChannel = null;

function showPage(pageId) {
  document.querySelectorAll(".page").forEach(page => {
    page.classList.remove("active");
  });

  document.getElementById(pageId).classList.add("active");
}

function message(text) {
  document.getElementById("message").textContent = text;
}

async function login() {
  const { data, error } = await db.auth.signInAnonymously();

  if (error) {
    message("Login error: " + error.message);
    return false;
  }

  currentUser = data.user;
  return true;
}

async function createRoom() {
  const name = document.getElementById("hostName").value.trim();

  if (!name) {
    message("Enter your name first.");
    return;
  }

  if (!await login()) return;

  const code = Math.random().toString(36)
    .substring(2, 8).toUpperCase();

  const { data, error } = await db
    .from("auction_rooms")
    .insert({
      room_code: code,
      host_id: currentUser.id,
      status: "waiting"
    })
    .select()
    .single();

  if (error) {
    message("Room error: " + error.message);
    return;
  }

  currentRoom = data;
  currentRole = "host";

  const { error: memberError } = await db
    .from("room_members")
    .insert({
      room_id: data.id,
      user_id: currentUser.id,
      player_name: name,
      role: "host"
    });

  if (memberError) {
    message("Member error: " + memberError.message);
    return;
  }

  openLobby();
}

async function joinRoom() {
  const code = document.getElementById("joinCode")
    .value.trim().toUpperCase();

  const name = document.getElementById("joinName")
    .value.trim();

  const role = document.getElementById("joinRole").value;

  if (!code || !name) {
    message("Enter room code and name.");
    return;
  }

  if (!await login()) return;

  const { data, error } = await db
    .from("auction_rooms")
    .select("*")
    .eq("room_code", code)
    .single();

  if (error || !data) {
    message("Room not found.");
    return;
  }

  const { error: memberError } = await db
    .from("room_members")
    .insert({
      room_id: data.id,
      user_id: currentUser.id,
      player_name: name,
      role: role
    });

  if (memberError) {
    message("Join error: " + memberError.message);
    return;
  }

  currentRoom = data;
  currentRole = role;
  openLobby();
}

async function openLobby() {
  document.getElementById("roomCodeDisplay").textContent =
    currentRoom.room_code;

  document.getElementById("startAuctionBtn").style.display =
    currentRole === "host" ? "block" : "none";

  showPage("lobbyPage");
  await loadMembers();

  if (roomChannel) {
    await db.removeChannel(roomChannel);
  }

  roomChannel = db.channel("room-" + currentRoom.id)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "room_members",
        filter: "room_id=eq." + currentRoom.id
      },
      loadMembers
    )
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "auction_rooms",
        filter: "id=eq." + currentRoom.id
      },
      async () => {
        const { data } = await db
          .from("auction_rooms")
          .select("*")
          .eq("id", currentRoom.id)
          .single();

        if (data) {
          currentRoom = data;

          if (data.status === "live") {
            showPage("auctionPage");
            await loadAuction();
          }
        }
      }
    )
    .subscribe();
}

async function loadMembers() {
  const { data, error } = await db
    .from("room_members")
    .select("player_name, role")
    .eq("room_id", currentRoom.id);

  if (error) {
    message("Member loading error: " + error.message);
    return;
  }

  document.getElementById("memberList").innerHTML =
    data.map(member =>
      `<div class="member">${escapeHTML(member.player_name)}
      — ${escapeHTML(member.role)}</div>`
    ).join("");

  document.getElementById("lobbyStatus").textContent =
    data.length + " member(s) joined";
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

async function startAuction() {
  if (currentRole !== "host") {
    message("Only the host can start the auction.");
    return;
  }

  const { data, error } = await db
    .from("auction_rooms")
    .update({ status: "live" })
    .eq("id", currentRoom.id)
    .eq("host_id", currentUser.id)
    .select()
    .single();

  if (error) {
    message("Start error: " + error.message);
    return;
  }

  currentRoom = data;
  showPage("auctionPage");
  message("Auction started!");
}

async function addPlayer() {
  if (currentRole !== "host") {
    message("Only the host can add players.");
    return;
  }

  const input = document.getElementById("playerName");
  const priceInput = document.getElementById("basePrice");

  const playerName = input.value.trim();
  const basePrice = Number(priceInput.value) || 0;

  if (!playerName) {
    message("Enter player name.");
    return;
  }

  const { error } = await db
    .from("auction_players")
    .insert({
      room_id: currentRoom.id,
      player_name: playerName,
      base_price: basePrice,
      status: "pending"
    });

  if (error) {
    message("Player error: " + error.message);
    return;
  }

  input.value = "";
  priceInput.value = "";

  message("Player added successfully!");
}

async function placeBid(team) {
  if (currentRole !== "captain") {
    message("Only captains can bid.");
    return;
  }

  const amountText = prompt("Enter your bid amount:");
  if (amountText === null) return;

  const amount = Number(amountText);

  if (!Number.isInteger(amount) || amount <= 0) {
    message("Enter a valid bid amount.");
    return;
  }

  const { data: players, error: playerError } = await db
    .from("auction_players")
    .select("id")
    .eq("room_id", currentRoom.id)
    .eq("status", "pending")
    .limit(1);

  if (playerError || !players || players.length === 0) {
    message("No pending player found.");
    return;
  }

  const { error } = await db
    .from("auction_bids")
    .insert({
      room_id: currentRoom.id,
      player_id: players[0].id,
      bidder_id: currentUser.id,
      team: team,
      amount: amount
    });

  if (error) {
    message("Bid error: " + error.message);
    return;
  }

  message("Bid submitted successfully!");
}

async function finishPlayer(status) {
  if (currentRole !== "host") {
    message("Only the host can finish a player.");
    return;
  }

  if (!["sold", "unsold"].includes(status)) {
    message("Invalid auction result.");
    return;
  }

  const { data: players, error: playerError } = await db
    .from("auction_players")
    .select("id")
    .eq("room_id", currentRoom.id)
    .eq("status", "pending")
    .limit(1);

  if (playerError || !players || players.length === 0) {
    message("No pending player found.");
    return;
  }

  const playerId = players[0].id;

  const { data: bids, error: bidError } = await db
    .from("auction_bids")
    .select("team, amount")
    .eq("room_id", currentRoom.id)
    .eq("player_id", playerId)
    .order("amount", { ascending: false })
    .limit(1);

  if (bidError) {
    message("Bid error: " + bidError.message);
    return;
  }

  const highestBid = bids && bids.length ? bids[0] : null;

  const updateData = status === "sold" && highestBid
    ? {
        status: "sold",
        team: highestBid.team,
        sold_price: highestBid.amount
      }
    : {
        status: "unsold",
        team: null,
        sold_price: 0
      };

  const { error } = await db
    .from("auction_players")
    .update(updateData)
    .eq("id", playerId)
    .eq("room_id", currentRoom.id)
    .eq("status", "pending");

  if (error) {
    message("Result error: " + error.message);
    return;
  }

  message(status === "sold" && highestBid
    ? "Player sold to " + highestBid.team + "!"
    : "Player marked unsold!");
}

async function leaveRoom() {
  if (roomChannel) {
    await db.removeChannel(roomChannel);
    roomChannel = null;
  }

  currentRoom = null;
  currentRole = null;
  showPage("home");
}
