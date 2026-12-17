#include "ble_comms.h"

#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <string.h>

#include "config.h"
#include "protocol.h"

namespace {

struct BleChunk {
  uint8_t len;
  uint8_t data[BLE_CHUNK_SIZE];
};

BleChunk txRing[BLE_TX_RING_CHUNKS];
size_t txHead = 0;
size_t txTail = 0;
size_t txCount = 0;
uint32_t lastBleSendMs = 0;

volatile bool bleConnected = false;
volatile bool bleDisconnectFlag = false;

BLEServer* bleServer = nullptr;
BLECharacteristic* bleTxCharacteristic = nullptr;

class IrrigationServerCallbacks : public BLEServerCallbacks {
  void onConnect(BLEServer* server) override {
    (void)server;
    bleConnected = true;
  }

  void onDisconnect(BLEServer* server) override {
    (void)server;
    if (bleConnected) {
      bleDisconnectFlag = true;
    }
    bleConnected = false;
    BLEDevice::startAdvertising();
  }
};

class IrrigationRxCallbacks : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    auto value = characteristic->getValue();
    if (value.length() > 0) {
      appQueueIncoming(SOURCE_BLE, (const uint8_t*)value.c_str(), (size_t)value.length());
    }
  }
};

}  // namespace

void bleInit() {
  BLEDevice::init(BLE_DEVICE_NAME);
  bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new IrrigationServerCallbacks());

  BLEService* service = bleServer->createService(BLE_SERVICE_UUID);

  BLECharacteristic* rxCharacteristic = service->createCharacteristic(
      BLE_RX_CHAR_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  rxCharacteristic->setCallbacks(new IrrigationRxCallbacks());

  bleTxCharacteristic = service->createCharacteristic(
      BLE_TX_CHAR_UUID, BLECharacteristic::PROPERTY_NOTIFY | BLECharacteristic::PROPERTY_READ);
  bleTxCharacteristic->addDescriptor(new BLE2902());

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(BLE_SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMaxPreferred(0x12);
  BLEDevice::startAdvertising();
}

bool bleIsConnected() {
  return bleConnected;
}

bool bleConsumeDisconnectFlag() {
  if (!bleDisconnectFlag) {
    return false;
  }
  bleDisconnectFlag = false;
  return true;
}

bool bleEnqueueLine(const char* line) {
  if (!bleConnected || line == nullptr) {
    return false;
  }
  size_t lineLen = strlen(line);
  size_t total = lineLen + 1;  // include the newline terminator
  size_t chunks = (total + BLE_CHUNK_SIZE - 1) / BLE_CHUNK_SIZE;
  if (chunks > (BLE_TX_RING_CHUNKS - txCount)) {
    return false;  // drop the whole line so the receiver never sees a partial JSON line
  }
  for (size_t offset = 0; offset < total; offset += BLE_CHUNK_SIZE) {
    BleChunk& chunk = txRing[txTail];
    size_t len = total - offset;
    if (len > BLE_CHUNK_SIZE) len = BLE_CHUNK_SIZE;
    chunk.len = (uint8_t)len;
    for (size_t i = 0; i < len; i++) {
      size_t sourceIndex = offset + i;
      chunk.data[i] = (sourceIndex < lineLen) ? (uint8_t)line[sourceIndex] : (uint8_t)'\n';
    }
    txTail = (txTail + 1) % BLE_TX_RING_CHUNKS;
    txCount++;
  }
  return true;
}

void bleLoop() {
  if (!bleConnected) {
    txHead = 0;
    txTail = 0;
    txCount = 0;
    return;
  }
  if (bleTxCharacteristic == nullptr || txCount == 0) {
    return;
  }
  uint32_t now = millis();
  if ((now - lastBleSendMs) < BLE_TX_SPACING_MS) {
    return;
  }
  lastBleSendMs = now;
  const BleChunk& chunk = txRing[txHead];
  bleTxCharacteristic->setValue((uint8_t*)chunk.data, chunk.len);
  bleTxCharacteristic->notify();
  txHead = (txHead + 1) % BLE_TX_RING_CHUNKS;
  txCount--;
}
