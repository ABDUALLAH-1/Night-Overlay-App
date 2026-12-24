if (typeof $ !== "undefined") {
    var firstCategory = false
    var firstVehicle = false
    var isAvailable = false
    var currentVehicleModel = ""
    var currentVehiclePrice = 0

    function loadVehicleData(model, price, available) {
        currentVehicleModel = model
        currentVehiclePrice = price
        isAvailable = available

        var car = {}
        var category = ''
        var data = window.VEHICLESHOP_DATA || {}
        for (var id in data.vehicles) {
            var found = data.vehicles[id].find(function(v) { return v.model === model; })
            if (found) {
                car = found
                category = id
                break
            }
        }

        $('.vehicleName').text(car.label || model)
        $('.vehiclePriceText').text(formatBalance(price))
        $('.total').text(formatBalance(price))

        // Only measured figures are shown; a car without one has no bar for it.
        loadStat('speed', car.speed)
        loadStat('brake', car.brake)
        loadStat('ace', car.accel)
        loadStat('seat', car.seats)
    }

    function loadStat(name, value) {
        $('.' + name + 'Value').closest('.info').toggle(!!value)
        $('.' + name + 'Value').text(name === 'seat' ? value : value + '/10')
        $('.' + name + 'Stick').removeClass('activeValue')
        for (var i = 1; i <= value; i++) $('.' + name + 'Stick' + i).addClass('activeValue')
    }

    $(function() {
        window.addEventListener('message', function(event) {
            var data = event.data   
            if(!data) return

            if(data.type == "addCategory" ) {
                let div = `<div onclick="selectCategory('`+data.name+`')" class="category category_`+data.name+`">
                <p class="categoryTitle">`+data.title+`</p>
                <img class="categoryImage" src="images/categories/`+data.image+`">
                </div>`
                $('#categoryArea').append(div)
                if(!firstCategory) {
                    selectCategory(data.name)
                    firstCategory = true
                }
            }
            if(data.type == "addVehicle" ) {
                let div = `<div onclick="selectVehicle('`+data.model+`', '`+data.price+`', `+data.available+`)" class="vehicle vehicle_`+data.model+`">
                <img src="images/vehicleBox.png" class="vehicleBox">
                <img src="/api/vehicle-images/`+data.model+`.png" class="vehicleImage" style="object-fit:contain" onerror="this.onerror=null;this.src=\'images/categories/sedan.png\'">
                <p class="vehicleText">`+data.label+`</p>
                <p class="vehiclePrice">`+formatBalance(data.price)+`</p>
                </div>`
                $('#vehicleArea').append(div)
                if(!firstVehicle) {
                    selectVehicle(data.model, data.price, data.available)
                    firstVehicle = true
                }
            }
            if(data.type == "loadVehicle" ) {
                $('.vehicleName').text(data.label)
                $('.vehiclePriceText').text(formatBalance(data.price))
                $('.total').text(formatBalance(data.price))
    
                loadMaxSpeed(data.maxSpeed)
                loadBreaking(data.breaking)
                loadTorque(data.torque)
                loadPower(data.power)
                loadAcceleration(data.acceleration)
                loadSeat(data.seat)
            }
            if(data.type == "open" ) {
                $('body').show()
            }
            if(data.type == "exit" ) {
                exit()
            }
            if(data.type == "hide" ) {
                $('body').hide()
            }
            if(data.type == "addColor" ) {
                let div = `<div onclick="changeColor(`+data.id+`)" class="colorPalete color_`+data.id+`"></div>`
                $('#colorArea').append(div)
                $('.color_'+data.id).css('background', "radial-gradient(50% 50% at 50% 50%, rgb("+data.color+") 0%, rgba("+data.color+", 0.62) 100%)")
            }
        })

        // Auto initialize from data.js in standalone mode
        if (window.VEHICLESHOP_DATA) {
            $('body').show()

            // Load colors
            if (window.VEHICLESHOP_DATA.colors) {
                window.VEHICLESHOP_DATA.colors.forEach(function(c) {
                    window.postMessage({
                        type: "addColor",
                        id: c.id,
                        color: c.r + ", " + c.g + ", " + c.b
                    }, "*")
                })
            }

            // Load categories
            if (window.VEHICLESHOP_DATA.categories) {
                window.VEHICLESHOP_DATA.categories.forEach(function(cat) {
                    window.postMessage({
                        type: "addCategory",
                        name: cat.id,
                        title: cat.title,
                        image: cat.image
                    }, "*")
                })
            }
        }
    })
    
    function changeColor(id) {
        if (window.parent) {
            window.parent.postMessage({ action: 'changeColor', id: id }, '*')
        }
    }
    
    function selectVehicle(vehicle, price, available) {
        $('.vehicle').removeClass('active')
        $('.vehicle_'+vehicle).addClass('active')
        
        loadVehicleData(vehicle, price, available)
        isAvailable = available

        if (window.parent) {
            window.parent.postMessage({
                action: 'selectVehicle',
                vehicle: vehicle,
                price: price
            }, '*')
        }
    }
    
    function selectCategory(id) {
        $('.category').removeClass('active')
        $('.category_'+id).addClass('active')
    
        $('.vehicle').remove()
        firstVehicle = false
    
        if (window.VEHICLESHOP_DATA && window.VEHICLESHOP_DATA.vehicles && window.VEHICLESHOP_DATA.vehicles[id]) {
            var list = window.VEHICLESHOP_DATA.vehicles[id]
            list.forEach(function(v) {
                window.postMessage({
                    type: "addVehicle",
                    model: v.model,
                    label: v.label,
                    price: v.price,
                    available: true
                }, "*")
            })
        }

        if (window.parent) {
            window.parent.postMessage({
                action: 'selectCategory',
                id: id
            }, '*')
        }
    }
    
    window.addEventListener("keyup", (event) => {
        event.preventDefault();
        if (event.keyCode == 27) {
            exit()
        }
    })
    
    function reset() {
        $('body').hide()
        $('.total').text(formatBalance(0))
        $('.category').remove()
        $('.vehicle').remove()
        $('.colorPalete').remove()
    
        firstCategory = false
        firstVehicle = false
    }
    
    function exit() {
        reset()
        if (window.parent) {
            window.parent.postMessage({ action: 'close' }, '*')
        }
    }
    
    function formatBalance(balance) {
        var formatter = new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: 'USD',
          });
       return formatter.format(balance)   
    }
    
    $(document).ready(function () {
        $(".input").on("keyup", function () {
          var value = $(this).val().toLowerCase();
          $(".vehicle").filter(function () {
            $(this).toggle($(this).text().toLowerCase().indexOf(value) > -1)
          });
        });
    });
    
    function rotate(status) {
        if (window.parent) {
            window.parent.postMessage({ action: 'rotate', status: status }, '*')
        }
    }
    
    let color = document.getElementById('colorInput');
    if (color) {
        color.addEventListener('input', function(e) {
            let newColor = hexToRgb(color.value)
            if (window.parent && newColor) {
                window.parent.postMessage({
                    action: 'changeColor',
                    r: newColor.r,
                    g: newColor.g,
                    b: newColor.b,
                    manuel: true
                }, '*')
            }
        });
    }
    
    function hexToRgb(hex) {
        var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result ? {
            r: parseInt(result[1], 16),
            g: parseInt(result[2], 16),
            b: parseInt(result[3], 16)
        } : null;
    }
    
    function buy(type) {
        if (window.parent) {
            window.parent.postMessage({
                action: 'buy',
                type: type,
                vehicle: currentVehicleModel,
                price: currentVehiclePrice
            }, '*')
        }
    }
    
    function testDrive() {
        if (window.parent) {
            window.parent.postMessage({
                action: 'testDrive',
                available: isAvailable,
                vehicle: currentVehicleModel
            }, '*')
        }
    }

    // Expose globals for HTML inline onclick handlers
    window.selectCategory = selectCategory
    window.selectVehicle = selectVehicle
    window.changeColor = changeColor
    window.rotate = rotate
    window.buy = buy
    window.testDrive = testDrive
    window.exit = exit
}
