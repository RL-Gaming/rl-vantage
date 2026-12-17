-- Vantage Link, Lua part (v11): missions, mission offers and the wares of the station you're docked at, written to
-- X4's log as VANTAGE| lines for the Vantage deck; and the deck's commands (accept a mission, buy, sell), read from
-- extensions/vantage_link/inbox.lua (or inbox.txt). Written from scratch for RL-Gaming's Vantage. Nothing here leaves your PC.
-- The Mission Director part (md/vantage_link.xml) raises "vantage.tick" every second.

local ffi = require("ffi")
local C = ffi.C

-- Declare what we use; skip any another addon already declared (redeclaring a type is an error).
for _, decl in ipairs({
	"typedef uint64_t UniverseID;",
	"UniverseID GetPlayerOccupiedShipID(void);",
	"UniverseID GetPlayerContainerID(void);",
	"UniverseID GetPlayerID(void);",
	"UniverseID GetContextByClass(UniverseID componentid, const char* classname, bool includeself);",
	"uint32_t GetNumCurrentMissionOffers(bool showninbbs);",
	"uint32_t GetCurrentMissionOffers(uint64_t* result, uint32_t resultlen, bool showninbbs);",
	"bool SetActiveMission(uint64_t missionid);",
	"uint64_t GetActiveMissionID(void);",
	"typedef struct { float x; float y; float z; float yaw; float pitch; float roll; } UIPosRot;",
	"void SetGuidance(UniverseID componentid, UIPosRot offset);",
	"void EndGuidance(void);",
	"typedef struct FILE FILE;",
	"FILE* fopen(const char* name, const char* mode);",
	"size_t fread(void* buf, size_t size, size_t count, FILE* f);",
	"int fclose(FILE* f);",
}) do pcall(ffi.cdef, decl) end

local INBOX = "extensions/vantage_link/inbox.txt"
local ticks = 0
local done = {}          -- command numbers already carried out this session
local probed = false

local function clean(v)
	if v == nil then return "" end
	return (tostring(v):gsub("[|\r\n]", " "))
end

local function out(kind, ...)
	local parts = { "VANTAGE", kind }
	for i = 1, select("#", ...) do parts[#parts + 1] = clean(select(i, ...)) end
	DebugError(table.concat(parts, "|"))
end

local function guarded(name, fn, ...)
	local ok, err = pcall(fn, ...)
	if not ok then out("luaerr", name, err) end
end

-- X4 blocks ffi fopen ("Access to FFI function 'fopen' is restricted"), and require of our own module while its
-- Protected UI Mode is on ("Only whitelisted modules are allowed"). So the deck also writes its commands as a Lua
-- file (inbox.lua: return [==[ lines ]==]), read with loadfile, else require, else io or fopen. Whichever works
-- first is kept. Every 3 s a VANTAGE|cmds|ok|<way> or VANTAGE|cmds|blocked|<why> line tells the deck.
local INBOX_MODULE = "extensions.vantage_link.inbox"
local INBOX_LUA = "extensions/vantage_link/inbox.lua"
local readers = {
	{ "loadfile", function()
		if type(loadfile) ~= "function" then return nil end
		local chunk, err = loadfile(INBOX_LUA)
		if not chunk then error(err or "loadfile failed") end
		local text = chunk()
		return type(text) == "string" and text or nil
	end },
	{ "io", function()
		if type(io) ~= "table" or not io.open then return nil end
		local f = io.open(INBOX, "rb")
		if not f then return nil end
		local text = f:read("*a")
		f:close()
		return text
	end },
	{ "require", function()
		if type(package) == "table" and package.loaded then package.loaded[INBOX_MODULE] = nil end
		local text = require(INBOX_MODULE)
		if type(text) ~= "string" then error("require gave " .. type(text) .. " (Protected UI Mode on?)") end
		return text
	end },
	{ "fopen", function()
		local f = C.fopen(INBOX, "rb")
		if f == nil then return nil end
		local chunks, buf = {}, ffi.new("char[4096]")
		while true do
			local n = tonumber(C.fread(buf, 1, 4096, f))
			if n <= 0 then break end
			chunks[#chunks + 1] = ffi.string(buf, n)
			if #chunks > 16 then break end
		end
		C.fclose(f)
		return chunks and table.concat(chunks)
	end },
}
local reader = nil       -- the reader that works
local readerNotes = {}   -- why the others don't, for the probe line
local nextTry = 0        -- with none working, try again every 30 ticks (each failed require logs an error)

local function readInbox()
	if reader then
		local ok, text = pcall(reader[2])
		if ok then return text end
		out("luaerr", "inbox-" .. reader[1], text)
		reader = nil
	end
	if ticks < nextTry then return nil end
	nextTry = ticks + 30
	for _, r in ipairs(readers) do
		local ok, text = pcall(r[2])
		if ok and text then
			reader = r
			out("lua", 15, "inbox=" .. r[1])
			return text
		end
		readerNotes[r[1]] = ok and "empty" or tostring(text):sub(1, 120)
	end
	return nil
end

local function playerShip()
	local ship = C.GetPlayerOccupiedShipID()
	if ship == 0 then
		local container = C.GetPlayerContainerID()
		if container ~= 0 and C.IsComponentClass and pcall(function() return C.IsComponentClass(container, "ship") end) then ship = container end
	end
	return ship
end

local function dockedStation(ship)
	if ship == 0 then return 0 end
	return C.GetContextByClass(ship, "container", false)
end

-- ---- what the deck sees --------------------------------------------------------------------------

-- v11: the briefing's objective steps ("1. text~~2. text"), the difficulty's name and where the mission points.
local function stepsText(list)
	local parts = {}
	for _, o in ipairs(type(list) == "table" and list or {}) do
		if o.text and o.text ~= "" then parts[#parts + 1] = (o.step and (tostring(o.step) .. ". ") or "") .. tostring(o.text):gsub("~~", "~") end
	end
	return table.concat(parts, "~~")
end
local function levelText(difficulty)
	local ok, text = pcall(function() return ConvertMissionLevelString(difficulty) end)
	if not ok or type(text) ~= "string" or text:find("ReadText", 1, true) then return "" end
	return text
end
-- "a · b" with only the parts that are there.
local function joinPlace(container, sector)
	local parts = {}
	if container and container ~= "" then parts[#parts + 1] = container end
	if sector and sector ~= "" and sector ~= container then parts[#parts + 1] = sector end
	return table.concat(parts, " · ")
end
-- v12: the faction's name as the game shows it ("hatikvah" -> "Hatikvah's Choice").
local function factionText(faction)
	if not faction or faction == "" then return "" end
	local ok, name = pcall(GetFactionData, faction, "name")
	return (ok and type(name) == "string") and name or ""
end
local function placeText(component)
	if not component or component == 0 then return "" end
	local ok, sector, container = pcall(GetComponentData, component, "sector", "containername")
	if not ok then return "" end
	return joinPlace(container, sector)
end

local function isActive(id)
	local ok, same = pcall(function() return ConvertIDTo64Bit(id) == C.GetActiveMissionID() end)
	return ok and same
end

local function sendMissions()
	local active = GetActiveMission and GetActiveMission() or nil
	local n = GetNumMissions()
	local count = 0
	for i = 1, n do
		local id, name, description, difficulty, threadtype, maintype, subtype, subtypename, faction, reward, rewardtext, steps, activestep, _, _, _, missiontime, _, abortable, _, associated = GetMissionDetails(i)
		if maintype ~= "tutorial" then
			local objective, timeout, progressname, cur, max = GetMissionObjective(i)
			local on = (i == active) or isActive(id)
			out("mission", tostring(id), name, on and 1 or 0, faction, reward, rewardtext, maintype, subtypename, difficulty, missiontime or -1, objective, cur or 0, max or 0, description,
				stepsText(steps), activestep or 0, levelText(difficulty), placeText(associated), factionText(faction))
			count = count + 1
		end
	end
	local offers = {}
	local num = C.GetNumCurrentMissionOffers(true)
	if num > 0 then
		local buf = ffi.new("uint64_t[?]", num)
		num = C.GetCurrentMissionOffers(buf, num, true)
		for i = 0, num - 1 do offers[#offers + 1] = buf[i] end
	end
	for _, oid in ipairs(offers) do
		local sid = tostring(oid)
		local name, description, difficulty, threadtype, maintype, subtype, subtypename, faction, reward, rewardtext, steps, _, _, oppfaction, licence, missiontime, offerduration, _, _, _, _, actor = GetMissionOfferDetails(ConvertStringToLuaID(sid))
		if name and maintype ~= "tutorial" then
			local where = ""
			if actor then
				local ok, sector, container = pcall(GetComponentData, actor, "sector", "containername")
				if ok then where = joinPlace(container, sector) end
			end
			out("offer", sid, name, faction, reward, rewardtext, maintype, subtypename, difficulty, offerduration or -1, where, description, stepsText(steps), levelText(difficulty), missiontime or -1, factionText(faction))
		end
	end
	out("missionsend", count, #offers)
end

local function sendDocked()
	local ship = playerShip()
	local station = dockedStation(ship)
	if station == 0 then out("docked", "") return end
	local station64 = ConvertStringTo64Bit(tostring(station))
	local name, owner, idcode = GetComponentData(station64, "name", "owner", "idcode")
	out("docked", tostring(station), name, owner, idcode)
	local list = GetTradeList(station64, ConvertStringTo64Bit(tostring(ship))) or {}
	for _, t in pairs(list) do
		if t.ware and not t.ismissionoffer then
			local wname = GetWareData(t.ware, "name")
			out("ware", tostring(ConvertIDTo64Bit(t.id)), t.ware, wname, t.isbuyoffer and "buys" or "sells", t.price, t.amount, t.minamount or 0)
		end
	end
	out("tradeend", station and 1 or 0)
end

-- ---- what the deck asks ----------------------------------------------------------------------------

local function accept(offerid)
	local details = { GetMissionOfferDetails(ConvertStringToLuaID(offerid)) }
	local actor = details[22]
	if not details[1] then return "gone" end
	if not actor then return "noactor" end
	SignalObject(actor, "accept", ConvertStringToLuaID(offerid))
	return "ok"
end

-- v11: make one of your missions the active (tracked) one, as the map's "Set active" does; "none" clears it.
local function track(missionid)
	if missionid == "none" then C.SetActiveMission(0) return "ok" end
	for i = 1, GetNumMissions() do
		local id = GetMissionDetails(i)
		if tostring(id) == missionid then
			C.SetActiveMission(ConvertIDTo64Bit(id))
			pcall(PlaySound, "ui_mission_set_active")
			return "ok"
		end
	end
	return "gone"
end

local function trade(offerid, amount)
	local ship = playerShip()
	if ship == 0 then return "noship" end
	if dockedStation(ship) == 0 then return "notdocked" end
	amount = tonumber(amount) or 0
	if amount <= 0 then return "noamount" end
	AddTradeToShipQueue(ConvertStringToLuaID(offerid), ConvertStringTo64Bit(tostring(ship)), amount, true)
	SignalObject(ConvertStringTo64Bit(tostring(C.GetPlayerID())), "docked_player_trade_added", ConvertStringToLuaID(tostring(ship)))
	return "ok"
end

-- v13: a fleet order for one of your ships; the MD cue "Order" (md/vantage_link.xml) gives it and answers
-- VANTAGE|ordered|<what>|<code>|<result>.
local orderKinds = { defend = true, attack = true, leave = true, come = true, stop = true, patrol = true,
	explore = true, offers = true, collect = true, fight = true, rescue = true }
local function order(code, what)
	if not orderKinds[what] then return "unknown" end
	if not code:match("^[%w%-]+$") then return "bad" end
	AddUITriggeredEvent("VantageLink", what, code)
	return "sent"
end

-- v15: plot a route to a station (by its code): MD's Route cue finds it and raises vantage.route with it; "none" ends
-- guidance. Answers VANTAGE|routed|<code>|ok|<name> (or notfound from MD).
local function route(code)
	if code == "none" then C.EndGuidance() out("routed", "none", "ok") return "ok" end
	if not code:match("^[%w%-]+$") then return "bad" end
	AddUITriggeredEvent("VantageLink", "route", code)
	return "sent"
end

RegisterEvent("vantage.route", function(_, station)
	guarded("route", function()
		local id = ConvertIDTo64Bit(station)
		C.SetGuidance(id, ffi.new("UIPosRot", 0))
		local code, name = GetComponentData(station, "idcode", "name")
		out("routed", code, "ok", name)
	end)
end)

local function runCommands()
	local text = readInbox()
	if not text then return end
	for line in text:gmatch("[^\r\n]+") do
		local seq, verb, a, b = line:match("^(%d+)|(%a+)|([^|]*)|?([^|]*)")
		if seq and not done[seq] then
			done[seq] = true
			local ok, result = pcall(function()
				if verb == "accept" then return accept(a) end
				if verb == "track" then return track(a) end
				if verb == "order" then return order(a, b) end
				if verb == "route" then return route(a) end
				if verb == "buy" or verb == "sell" then return trade(a, b) end
				return "unknown"
			end)
			out("done", seq, verb, ok and result or ("error " .. tostring(result)))
		end
	end
end

local function probe()
	probed = true
	readInbox()
	local notes = {}
	for _, r in ipairs(readers) do notes[#notes + 1] = r[1] .. "=" .. (readerNotes[r[1]] or (reader == r and "yes" or "-")) end
	out("lua", 15, "io=" .. type(io), "require=" .. type(require), "package=" .. type(package), "loadfile=" .. type(loadfile), table.concat(notes, ";"))
end

local function onTick()
	ticks = ticks + 1
	if not probed then guarded("probe", probe) end
	guarded("commands", runCommands)
	if ticks % 3 == 1 then
		if reader then out("cmds", "ok", reader[1])
		else out("cmds", "blocked", readerNotes.loadfile or readerNotes.require or "no way to read the inbox") end
		guarded("missions", sendMissions)
		guarded("docked", sendDocked)
	end
end

RegisterEvent("vantage.tick", function() guarded("tick", onTick) end)
