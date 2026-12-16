-- Vantage Link, Lua part (v9): missions, mission offers and the wares of the station you're docked at, written to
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

-- X4 blocks ffi fopen ("Access to FFI function 'fopen' is restricted"), so the deck also writes its commands as a
-- Lua file (inbox.lua: return [==[ lines ]==]) that is loaded again with require each time. Whichever way works
-- first is kept, and said once in a VANTAGE|lua line.
local INBOX_MODULE = "extensions.vantage_link.inbox"
local readers = {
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
		return type(text) == "string" and text or nil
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

local function readInbox()
	if reader then
		local ok, text = pcall(reader[2])
		if ok then return text end
		out("luaerr", "inbox-" .. reader[1], text)
		reader = nil
	end
	for _, r in ipairs(readers) do
		local ok, text = pcall(r[2])
		if ok and text then
			reader = r
			out("lua", 9, "inbox=" .. r[1])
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

local function sendMissions()
	local active = GetActiveMission and GetActiveMission() or nil
	local n = GetNumMissions()
	local count = 0
	for i = 1, n do
		local id, name, description, difficulty, threadtype, maintype, subtype, subtypename, faction, reward, rewardtext, _, _, _, _, _, missiontime, _, abortable = GetMissionDetails(i)
		if maintype ~= "tutorial" then
			local objective, timeout, progressname, cur, max = GetMissionObjective(i)
			out("mission", tostring(id), name, (i == active) and 1 or 0, faction, reward, rewardtext, maintype, subtypename, difficulty, missiontime or -1, objective, cur or 0, max or 0, description)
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
		local name, description, difficulty, threadtype, maintype, subtype, subtypename, faction, reward, rewardtext, _, _, _, oppfaction, licence, missiontime, offerduration, _, _, _, _, actor = GetMissionOfferDetails(ConvertStringToLuaID(sid))
		if name and maintype ~= "tutorial" then
			local where = ""
			if actor then
				local ok, sector, container = pcall(GetComponentData, actor, "sector", "containername")
				if ok then where = (container or "") .. ((sector and sector ~= "") and (" · " .. sector) or "") end
			end
			out("offer", sid, name, faction, reward, rewardtext, maintype, subtypename, difficulty, offerduration or -1, where, description)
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

local function runCommands()
	local text = readInbox()
	if not text then return end
	for line in text:gmatch("[^\r\n]+") do
		local seq, verb, a, b = line:match("^(%d+)|(%a+)|([^|]*)|?([^|]*)")
		if seq and not done[seq] then
			done[seq] = true
			local ok, result = pcall(function()
				if verb == "accept" then return accept(a) end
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
	out("lua", 9, "io=" .. type(io), "require=" .. type(require), "package=" .. type(package), "loadfile=" .. type(loadfile), table.concat(notes, ";"))
end

local function onTick()
	ticks = ticks + 1
	if not probed then guarded("probe", probe) end
	guarded("commands", runCommands)
	if ticks % 3 == 1 then
		guarded("missions", sendMissions)
		guarded("docked", sendDocked)
	end
end

RegisterEvent("vantage.tick", function() guarded("tick", onTick) end)
